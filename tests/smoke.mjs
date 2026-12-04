// Smoke tests: drive the built site in a phone-sized Chromium and check the main features.
//   npm run build && npm test           (starts `vite preview` on dist/)
//   BASE_URL=https://… npm test         (tests an already running / deployed site)
// Exits with status 1 if any check fails. Run in CI before deploying (pages.yml).
import { spawn } from 'node:child_process';
import { chromium, devices } from 'playwright';

const failures = [];
let passed = 0;
function check(name, ok, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
  console.log(`${ok ? '✓' : '✗'} ${name}${!ok && detail ? ` — ${detail}` : ''}`);
}

async function startPreview() {
  // own process group, so the whole npx -> vite tree can be stopped at the end
  const proc = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: ['ignore', 'pipe', 'inherit'], detached: true });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('vite preview did not start')), 30000);
    proc.stdout.on('data', (d) => { if (String(d).includes('4173')) { clearTimeout(t); resolve(); } });
    proc.on('exit', (c) => reject(new Error(`vite preview exited (${c})`)));
  });
  return proc;
}

const preview = process.env.BASE_URL ? null : await startPreview();
const BASE = process.env.BASE_URL ?? 'http://localhost:4173/taiwan-population-heatmap/';
// the place in the URL, relative to the site: '' | '桃園市/' | '桃園市/中壢區/'
const placeOf = (p) => p.evaluate(() => decodeURIComponent(location.pathname).replace(/^.*?\/taiwan-population-heatmap\//, ''));
// comparison layers in the URL (?c=a.b_c)
const layersOf = (p) => p.evaluate(() => (new URLSearchParams(location.search).get('c') ?? '').split('_').filter(Boolean).length);
// use the system Chromium when one is provided (e.g. a preinstalled browser)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];

async function newPage() {
  const page = await (await browser.newContext({ ...devices['Pixel 7'] })).newPage();
  page.setDefaultTimeout(10000); // fail fast instead of hanging on a missing element
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return page;
}
const settle = (page, ms = 1200) => page.waitForTimeout(ms);
const text = (page, sel) => page.textContent(sel).then((t) => (t ?? '').trim());
// tap the centre of the largest coloured area (avoids islets, buttons and the sheet)
async function tapBiggest(page) {
  const pt = await page.$$eval('#map path.area:not(.off)', (ps) => {
    let best = null;
    for (const el of ps) {
      const r = el.getBoundingClientRect();
      const a = r.width * r.height;
      if (r.top > 120 && r.bottom < innerHeight - 160 && (!best || a > best.a)) best = { a, x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }
    return best;
  });
  await page.mouse.click(pt.x, pt.y);
}

try {
  const page = await newPage();

  // --- national map
  await page.goto(BASE, { waitUntil: 'networkidle' });
  check('national map draws 368 towns', (await page.locator('#map path.area').count()) === 368);
  check('legend shows the default metric and period', (await text(page, '#legend .ends')).startsWith('人口增加數・近 5 年'));
  check('page is not wider than the phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  // --- island insets: an empty spot in the dashed box opens the county; 連江縣 shows one panel per town
  const box = await page.locator('#map .inset-frame.hit').first().boundingBox();
  await page.mouse.click(box.x + box.width - 8, box.y + 8);
  await settle(page);
  check('tapping the 連江縣 box opens the county', (await placeOf(page)) === '連江縣/');
  check('連江縣 shows one panel per township', (await page.locator('#map .panel-title').count()) === 4);
  await page.goto(`${BASE}澎湖縣/`, { waitUntil: 'networkidle' });
  check('澎湖縣 shows the main islands, 望安 and 七美 as panels', (await page.$$eval('#map .panel-title', (t) => t.map((x) => x.textContent).join('/'))) === '澎湖本島/望安鄉/七美鄉');
  await page.goto(BASE, { waitUntil: 'networkidle' });

  // --- national -> county -> town -> village card
  // tap the largest 桃園市 district on the national map
  const ty = await page.$$eval('#map path.area:not(.off)', (ps) => {
    let best = null;
    for (const el of ps) {
      if (!el.__data__?.code?.startsWith('68000')) continue;
      const r = el.getBoundingClientRect();
      if (!best || r.width * r.height > best.a) best = { a: r.width * r.height, x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }
    return best;
  });
  await page.mouse.click(ty.x, ty.y);
  await settle(page);
  check('tapping a district opens 桃園市', (await text(page, '#crumbs')).includes('桃園市'));
  check('county map draws its villages', (await page.locator('#map path.area:not(.off)').count()) > 400);
  await tapBiggest(page);
  await settle(page);
  check('tapping a village opens its town page', /^桃園市\/[^/]+\/$/.test(await placeOf(page)), await placeOf(page));
  check('town page has a three-level breadcrumb', (await page.locator('#crumbs a').count()) === 2);
  await tapBiggest(page);
  await settle(page, 1500);
  check('tapping a village on a town page opens its card', await page.isVisible('#sheet'));
  check('village card shows the population trend chart', (await page.locator('#sheet-body .trend svg').count()) === 1);
  await page.click('#sheet-close');

  // --- metrics and baselines
  await page.click('#seg-kind button[data-v="s"]');
  await page.click('#seg-unit button[data-v="r"]');
  check('metric toggles switch the legend', (await text(page, '#legend .ends')).startsWith('社會增加率'));
  await page.click('#seg-base button[data-v="town"]');
  check('town baseline is available on town pages', (await text(page, '#legend .ends')).includes('區各里比'));
  // fading small villages: offered for rates on village maps, off by default, kept in the URL
  const fills = () => page.$$eval('#map path.area:not(.off)', (ps) => ps.map((e) => e.getAttribute('fill')).join('|'));
  const plain = await fills();
  check('the fade box is offered for rates and starts unticked', (await page.isVisible('#fade-toggle')) && !(await page.isChecked('#fade-toggle')));
  await page.check('#fade-toggle');
  await settle(page, 300);
  check('ticking it fades small villages and goes into the link', (await fills()) !== plain && (await page.evaluate(() => location.search)).includes('f=1'));
  await page.uncheck('#fade-toggle');
  await settle(page, 300);
  check('unticking it restores the colours', (await fills()) === plain);
  await page.click('#seg-kind button[data-v="p"]');
  await page.click('#seg-unit button[data-v="n"]');
  await page.click('#seg-base button[data-v="national"]');

  // --- natural increase
  await page.click('#seg-kind button[data-v="z"]');
  check('natural increase metric', (await text(page, '#legend .ends')).startsWith('自然增加數'));
  await page.click('#seg-unit button[data-v="r"]');
  check('natural increase rate', (await text(page, '#legend .ends')).startsWith('自然增加率'));
  await page.click('#seg-unit button[data-v="n"]');

  // --- births
  await page.click('#seg-kind button[data-v="b"]');
  check('births metric centres on the median', (await text(page, '#legend .ends')).startsWith('出生數') && (await text(page, '#legend .ticks')).includes('中位數'));
  await page.click('#seg-unit button[data-v="r"]');
  check('birth rate centres on the average', (await text(page, '#legend .ends')).startsWith('出生率') && (await text(page, '#legend .ticks')).includes('‰'));
  await page.click('#seg-unit button[data-v="f"]');
  check('general fertility rate centres on the average', (await text(page, '#legend .ends')).startsWith('一般生育率') && (await text(page, '#legend .ticks')).includes('平均'));
  await page.click('#seg-unit button[data-v="n"]');

  // --- age structure
  await page.click('#seg-kind button[data-v="a"]');
  check('age structure opens on the 5-year change of the 65+ share', (await text(page, '#legend .ends')).startsWith('65歲以上人口比例變化・近 5 年') && await page.isVisible('#btn-play'));
  await page.selectOption('#sel-period', 'L');
  check('age structure shows the latest 65+ share', (await text(page, '#legend .ends')).startsWith('65歲以上人口比例・'));
  check('age legend is centred on the national share', (await text(page, '#legend .ticks')).includes('全國'));
  check('playback is hidden for the latest age shares', await page.isHidden('#btn-play'));
  await page.selectOption('#sel-age', 'w');
  check('age toggle switches to 15–64', (await text(page, '#legend .ends')).startsWith('15–64歲人口比例') && (await text(page, '#legend .ticks')).includes('全國 68'));
  await page.selectOption('#sel-age', 'r');
  check('age toggle switches to 0–14', (await text(page, '#legend .ends')).startsWith('0–14歲人口比例'));
  await page.selectOption('#sel-age', 'd');
  check('age toggle switches to the dependency ratio', (await text(page, '#legend .ends')).startsWith('扶養比') && (await text(page, '#legend .ticks')).includes('全國 47'));
  await page.selectOption('#sel-age', 'i');
  check('aging index is centred on the national index', (await text(page, '#legend .ends')).startsWith('老化指數・') && (await text(page, '#legend .ticks')).includes('全國 18'));
  await page.selectOption('#sel-age', 'm');
  check('median age is centred on the national median', (await text(page, '#legend .ends')).startsWith('年齡中位數・') && (await text(page, '#legend .ticks')).includes('全國 46.'));
  await page.selectOption('#sel-age', 'r');
  await tapBiggest(page);
  await settle(page, 800);
  check('age card shows the shares, dependency ratio, aging index and median age', (await page.locator('#sheet-body .kpi').count()) === 6);
  await page.click('#sheet-close');
  await page.selectOption('#sel-period', { label: '近 5 年變化' });
  check('age period shows the change in share points', (await text(page, '#legend .ends')).startsWith('0–14歲人口比例變化') && (await text(page, '#legend .ticks')).includes('%') && (await text(page, '#legend .ticks')).includes('−'));
  check('age change can be played', await page.isVisible('#btn-play'));
  await page.selectOption('#sel-age', 'w');
  await page.click('#seg-kind button[data-v="p"]');
  check('the age menu is only offered for the age structure', (await page.isHidden('#wrap-age')) && (await page.isHidden('#seg-unit button[data-v="w"]')) && (await text(page, '#legend .ends')).startsWith('人口增加數'));
  await page.click('#seg-unit button[data-v="n"]');

  // --- households
  const periods = () => page.$$eval('#sel-period option', (os) => os.map((o) => o.value));
  await page.click('#seg-kind button[data-v="h"]');
  check('households open on the 5-year change in households', (await text(page, '#legend .ends')).startsWith('戶數增加數・近 5 年') && !(await periods()).includes('L'));
  await page.click('#seg-unit button[data-v="r"]');
  check('household growth rate', (await text(page, '#legend .ends')).startsWith('戶數增加率'));
  await page.click('#seg-unit button[data-v="p"]');
  await page.selectOption('#sel-period', 'L');
  check('people per household has a latest level centred on the national average', (await text(page, '#legend .ends')).startsWith('平均每戶人數・') && (await text(page, '#legend .ticks')).includes('全國 2.'));
  await page.selectOption('#sel-period', { label: '近 5 年變化' });
  await tapBiggest(page);
  await settle(page, 800);
  check('household card shows the change in households and people per household', (await page.locator('#sheet-body .kpi').count()) === 3 && (await text(page, '#sheet-body')).includes('戶數'));
  await page.click('#sheet-close');
  await page.click('#seg-kind button[data-v="p"]');
  check('每戶人數 is only offered for households', (await page.isHidden('#seg-unit button[data-v="p"]')) && (await text(page, '#legend .ends')).startsWith('人口增加數'));

  // --- name labels toggle
  const before = await page.locator('#map text.label:not([display="none"])').count();
  await page.click('#btn-labels');
  const after = await page.locator('#map text.label:not([display="none"])').count();
  await page.click('#btn-labels');
  check('name toggle hides map labels', before > 0 && after === 0, `${before} → ${after}`);

  // --- ranking list
  await page.click('#btn-list');
  await settle(page, 300);
  check('ranking list lists villages', (await page.locator('.rank li').count()) > 5);
  await page.click('#sheet-close');

  // --- comparison with neighbours
  await page.goto(`${BASE}桃園市/`, { waitUntil: 'networkidle' });
  await settle(page, 500);
  const adds = await page.locator('.cmp-btn.add').count();
  check('county page shows + buttons for neighbours', adds >= 3, `${adds}`);
  await page.locator('.cmp-btn.add').first().click();
  await settle(page, 1500);
  check('+ adds a comparison layer', (await page.locator('.cmp-btn.remove').count()) === 1 && (await layersOf(page)) === 1);
  await page.locator('.cmp-btn.add').first().click();
  await settle(page, 1500);
  const overlaps = await page.evaluate(() => {
    const rs = [...document.querySelectorAll('.cmp-btn')].map((e) => e.getBoundingClientRect());
    let n = 0;
    for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
      const a = rs[i], b = rs[j];
      if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) n++;
    }
    return n;
  });
  check('compare buttons do not overlap', overlaps === 0, `${overlaps} overlaps`);
  await page.click('#btn-cmp');
  await settle(page, 400);
  check('comparison table lists the county and each layer', (await page.locator('.cmp-table tbody tr').count()) === 3);
  await page.click('#sheet-close');
  await page.locator('.cmp-btn.remove').first().click();
  await settle(page, 1500);
  check('− removes layers', (await page.locator('.cmp-btn.remove').count()) <= 1);

  // one − per direction: add twice on the same side, then take back the outer one
  await page.goto(`${BASE}桃園市/`, { waitUntil: 'networkidle' });
  await settle(page, 500);
  const westAdd = async () => {
    const btn = page.locator('.cmp-btn.add').first();
    const pos = await btn.evaluate((e) => e.style.left + ',' + e.style.top);
    await btn.click();
    await settle(page, 1500);
    return pos;
  };
  const slot = await westAdd();
  const addAgain = await page.$$eval('.cmp-btn.add', (bs, p) => bs.findIndex((b) => b.style.left + ',' + b.style.top === p), slot);
  if (addAgain >= 0) { await page.locator('.cmp-btn.add').nth(addAgain).click(); await settle(page, 1500); }
  const layers = await layersOf(page);
  check('one − per direction even with two layers there', (await page.locator('.cmp-btn.remove').count()) === 1 && layers === (addAgain >= 0 ? 2 : 1), `${layers} layers`);
  await page.locator('.cmp-btn.remove').click();
  await settle(page, 1500);
  const toast = await text(page, '#toast');
  check('− takes back only the outermost layer', (await layersOf(page)) === layers - 1);
  check('notices name the areas without direction / layer wording', toast.startsWith('已移除：') && !/[方層]/.test(toast), toast);

  // --- playback
  await page.click('#btn-play');
  await settle(page, 2800);
  const frame = await text(page, '#frame-main');
  check('playback advances frames', frame !== '' && frame !== '107年底', frame);
  await page.click('#tl-toggle');
  await page.$eval('#tl-slider', (el) => { el.value = '0'; el.dispatchEvent(new Event('input')); });
  check('slider scrubs to the first frame', (await text(page, '#frame-main')) === '107年底');
  await page.click('#seg-tlstep button[data-v="month"]');
  check('month steps switch the frame label', (await text(page, '#frame-main')).match(/^\d+年\d+月$/) !== null);

  // --- shared URL restores settings and playback
  const shared = page.url();
  const other = await newPage();
  await other.goto(shared, { waitUntil: 'networkidle' });
  await settle(other, 1500);
  check('shared link restores playback and frame', !(await other.isHidden('#timeline')) && (await text(other, '#frame-main')) === (await text(page, '#frame-main')));
  await page.click('#tl-close');
  check('closing playback restores the period view', await page.isVisible('#sel-period'));

  // --- saving the playback as GIF / MP4
  await other.goto(`${BASE}?k=b&u=r&tl=step.year.0`, { waitUntil: 'networkidle' });
  await settle(other, 800);
  for (const fmt of ['gif', 'mp4']) {
    await other.click('#tl-export');
    await settle(other, 300);
    const usable = await other.isEnabled(`input[name="dl-fmt"][value="${fmt}"]`);
    if (!usable) { check(`${fmt} export is offered or explained`, (await text(other, '#dl-mp4-note')).length > 0); await other.click('#sheet-close'); continue; }
    await other.check(`input[name="dl-fmt"][value="${fmt}"]`);
    await other.click('#dl-go');
    await other.waitForSelector('#dl-save, #dl-result .hint', { timeout: 120000 });
    const made = await other.evaluate(async () => {
      const a = document.querySelector('#dl-save');
      if (!a) return null;
      const blob = await (await fetch(a.href)).blob();
      return { type: blob.type, size: blob.size, name: a.getAttribute('download') };
    });
    check(`playback exports as ${fmt.toUpperCase()}`, made && made.size > 20000 && made.type === (fmt === 'gif' ? 'image/gif' : 'video/mp4') && made.name.endsWith(`.${fmt}`), JSON.stringify(made));
    await other.click('#sheet-close');
  }
  check('export leaves the map on its frame', (await text(other, '#frame-main')) === '107年2–12月', await text(other, '#frame-main'));

  // --- each place has its own static page: title, summary and links readable without JavaScript
  // fetched by the page (not by JavaScript rendering), so this is what a crawler receives
  const fetchText = (u) => other.evaluate((x) => fetch(x).then((r) => r.text()), u);
  const raw = await fetchText(`${BASE}${encodeURI('桃園市/中壢區/')}`);
  check('town page is served with its own title and summary', raw.includes('<title>中壢區人口變化熱圖（桃園市）') && raw.includes('<h1>桃園市中壢區人口變化</h1>') && raw.includes('application/ld+json'));
  const sitemap = await fetchText(`${BASE}sitemap.xml`);
  check('sitemap lists the national, county and town pages', (sitemap.match(/<loc>/g) ?? []).length === 391);
  await other.goto(`${BASE}桃園市/中壢區/`, { waitUntil: 'networkidle' });
  await settle(other, 800);
  const plainCrumbs = await text(other, '#crumbs'), plainLegend = await text(other, '#legend .ends');
  check('a plain place link opens the town with defaults', plainCrumbs.includes('中壢區') && plainLegend.startsWith('人口增加數・近 5 年'), `${plainCrumbs} | ${plainLegend}`);
  await other.evaluate(() => { window.__sameDoc = true; });
  await other.locator('#summary a', { hasText: '平鎮區' }).first().click();
  await settle(other, 800);
  check('summary links navigate in place and update the title', (await placeOf(other)) === '桃園市/平鎮區/' && (await other.evaluate(() => window.__sameDoc)) === true && (await other.title()).startsWith('平鎮區'));
  await other.goBack();
  await settle(other, 800);
  check('back returns to the previous place', (await placeOf(other)) === '桃園市/中壢區/' && (await text(other, '#summary h1')).includes('中壢區'));

  check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('test run completed', false, e.message);
} finally {
  await browser.close();
  if (preview) {
    try { process.kill(-preview.pid); } catch { /* already gone */ }
  }
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log(failures.map((f) => `  ✗ ${f}`).join('\n'));
  process.exit(1);
}
process.exit(0);
