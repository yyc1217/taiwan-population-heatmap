// The text about a place: page title, meta description and a written summary with links.
// Pure functions of the site data, shared by the app (on navigation) and scripts/build_pages.mjs
// (which writes it into each place's static page for search engines).
import { pathOf, townShort } from './places.js';

const NAME = '台灣人口熱圖';
const int = (v) => Math.round(v).toLocaleString('en-US');
const signed = (v) => (Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : '') + int(Math.abs(v));
const pct = (v, d = 1) => `${(v * 100).toFixed(d)}%`;
const change = (v) => (Math.round(v) >= 0 ? `增加 ${int(v)} 人` : `減少 ${int(-v)} 人`);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// record: [期初, 期末, 自然增加, 社會增加, 村里調整, 增長率, 社會增加率, 出生, 出生率, 死亡]
const grow = (r) => r[1] - r[0] - r[4];
const months = (p) => (+p.end.slice(0, -2) - +p.start.slice(0, -2)) * 12 + (+p.end.slice(-2) - +p.start.slice(-2));

function sumRecs(recs) {
  const s = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const r of recs) for (const j of [0, 1, 2, 3, 4, 7, 9]) s[j] += r[j] ?? 0;
  return s;
}

// one place: { name, full, rec5, rec1, age: [population, 65+, 0–14, households], age5: the same 5 years
// earlier (for the change in households), children: [{ code, name, rec5 }] }
function placeData(meta, towns, villages, code) {
  const p5 = Math.max(0, meta.periods.findIndex((p) => p.id === '5y'));
  const p1 = Math.max(0, meta.periods.findIndex((p) => p.id === '1y'));
  if (!code) {
    const cs = Object.entries(meta.counties);
    return {
      name: '台灣', full: '台灣',
      rec5: sumRecs(cs.map(([, c]) => c.v[p5])), rec1: sumRecs(cs.map(([, c]) => c.v[p1])), age: meta.age.nat,
      age5: cs.every(([, c]) => c.ah?.[p5]?.[3]) ? [0, 1, 2, 3].map((j) => cs.reduce((t, [, c]) => t + c.ah[p5][j], 0)) : null,
      unit: '縣市', children: cs.map(([cc, c]) => ({ code: cc, name: c.name, rec5: c.v[p5] })),
    };
  }
  const cc = code.slice(0, 5);
  if (code.length === 5) {
    const c = meta.counties[cc];
    return {
      name: c.name, full: c.name, rec5: c.v[p5], rec1: c.v[p1], age: c.a, age5: c.ah?.[p5],
      unit: '鄉鎮市區',
      children: Object.keys(towns).filter((t) => t.startsWith(cc)).map((t) => ({ code: t, name: townShort(towns, t), rec5: towns[t].v[p5] })),
    };
  }
  const t = towns[code];
  return {
    name: townShort(towns, code), full: t.n, county: meta.counties[cc].name, rec5: t.v[p5], rec1: t.v[p1], age: t.a, age5: t.ah?.[p5],
    unit: '里',
    children: Object.entries(villages ?? {}).filter(([, v]) => v.t === code && v.v?.[p5]).map(([vc, v]) => ({ code: vc, name: v.n, rec5: v.v[p5] })),
  };
}

// href(code) -> the link to a place (a path on the site, or a hash in the preview)
export function placeText(meta, towns, villages, code, href) {
  const d = placeData(meta, towns, villages, code);
  const p5 = meta.periods.find((p) => p.id === '5y') ?? meta.periods[0];
  const years = months(p5) / 12;
  const r = d.rec5, n5 = grow(r), n1 = grow(d.rec1);
  const rate = r[7] * 1000 / r[0] / years;
  const [pop, old, young] = d.age ?? [r[1], 0, 0];
  const [, natOld, natYoung] = meta.age.nat;
  const natPop = meta.age.nat[0];

  const level = !code ? 0 : code.length === 5 ? 1 : 2;
  const what = '各里人口增減、出生率與高齡化';
  const title = level === 0
    ? `${NAME}｜各鄉鎮市區、村里人口增減與少子化、高齡化地圖`
    : level === 1 ? `${d.name}人口變化熱圖：${what}｜${NAME}` : `${d.name}人口變化熱圖（${d.county}）：${what}｜${NAME}`;
  const h1 = level === 0 ? NAME : level === 1 ? `${d.name}人口變化` : `${d.county}${d.name}人口變化`;

  const g = n5 / r[0];
  const lead = `${d.full}戶籍人口 ${int(pop)} 人（${meta.endLabel}）。${p5.label}人口${change(n5)}（${g > 0 ? '+' : g < 0 ? '−' : ''}${pct(Math.abs(g))}）`;
  const description = level === 0
    ? `用地圖看全台 368 個鄉鎮市區與 7,700 多個村里的戶籍人口增減、遷入遷出、出生率與年齡結構，可播放歷年變化、與鄰近地區比較。資料來自內政部戶政司，每兩個月更新。`
    : `${d.full}${p5.label}人口${change(n5)}，出生率 ${rate.toFixed(1)}‰，65 歲以上占 ${pct(old / pop)}。用地圖看各里人口增減、遷入遷出、出生與年齡結構，資料來自內政部戶政司，每兩個月更新。`;

  const ranked = [...d.children].filter((c) => c.rec5).sort((a, b) => grow(b.rec5) - grow(a.rec5));
  const k = Math.min(5, Math.floor(ranked.length / 2));
  const item = (c) => {
    const nm = level < 2 ? `<a href="${esc(href(c.code))}">${esc(c.name)}</a>` : esc(c.name);
    return `<li>${nm} ${signed(grow(c.rec5))} 人</li>`;
  };
  const links = (list) => `<ul class="links">${list.map((c) => `<li><a href="${esc(href(c.code))}">${esc(c.name)}</a></li>`).join('')}</ul>`;

  // general fertility rate over the 5 years (births per 1,000 women aged 15–49 a year): the record's,
  // or for the whole country the national rate behind the town scale
  const gf = level ? r[11] : meta.scales.town[p5.id]?.gf?.c;
  const gfTxt = gf == null ? '' : `，一般生育率每年 ${gf.toFixed(1)}‰（每千名 15–49 歲女性）`;
  // aging index (65+ per 100 aged 0–14) and median age
  const aging = () => {
    const ai = young ? Math.round(old / young * 100) : null, ma = d.age?.[5];
    const nat = meta.age.nat;
    const natTxt = level ? `（全國 ${Math.round(nat[1] / nat[2] * 100)}、${nat[5].toFixed(1)} 歲）` : '';
    if (ai == null || ma == null) return '';
    return `老化指數 ${ai}（每 100 個 0–14 歲對 ${ai} 個 65 歲以上），年齡中位數 ${ma.toFixed(1)} 歲${natTxt}。`;
  };
  // households: how many, how they changed over the 5 years, people per household
  const households = () => {
    const hh = d.age?.[3], hh0 = d.age5?.[3], natHh = meta.age.nat[3];
    if (!hh) return '';
    const dh = hh0 ? hh - hh0 : null;
    return `戶數 ${int(hh)} 戶${dh == null ? '' : `，${p5.label}${dh >= 0 ? `增加 ${int(dh)} 戶` : `減少 ${int(-dh)} 戶`}（${dh > 0 ? '+' : dh < 0 ? '−' : ''}${pct(Math.abs(dh) / hh0)}）`}，平均每戶 ${(pop / hh).toFixed(2)} 人${level ? `（全國 ${(natPop / natHh).toFixed(2)} 人）` : ''}。`;
  };
  let html = `<h1>${esc(h1)}</h1>
<p>${esc(lead)}，其中社會增加（遷入 − 遷出）${signed(r[3])} 人、自然增加（出生 − 死亡）${signed(r[2])} 人；近 1 年${change(n1)}。</p>
<p>${esc(p5.label)}共出生 ${int(r[7])} 人，出生率每年 ${rate.toFixed(1)}‰${gfTxt}；死亡 ${int(r[9])} 人。65 歲以上人口占 ${pct(old / pop)}，15–64 歲占 ${pct((pop - old - young) / pop)}，0–14 歲占 ${pct(young / pop)}${level ? `（全國分別是 ${pct(natOld / natPop)}、${pct((natPop - natOld - natYoung) / natPop)}、${pct(natYoung / natPop)}）` : ''}。扶養比 ${pct((old + young) / (pop - old - young))}（每 100 個 15–64 歲的人扶養 ${Math.round((old + young) / (pop - old - young) * 100)} 人${level ? `，全國 ${pct((natOld + natYoung) / (natPop - natOld - natYoung))}` : ''}）。${aging()}${households()}</p>`;
  if (k > 0) {
    // where every place shrank (or grew), the top of the list "shrank least" (or "grew least")
    // a "grew most" list holds only places that grew, a "shrank most" list only places that shrank
    const up = ranked.filter((c) => grow(c.rec5) > 0), down = ranked.filter((c) => grow(c.rec5) < 0).reverse();
    const [top, topList] = up.length ? ['增加最多', up.slice(0, k)] : ['減少最少', ranked.slice(0, k)];
    const [bottom, bottomList] = down.length ? ['減少最多', down.slice(0, k)] : ['增加最少', ranked.slice(-k).reverse()];
    html += `<h2>${esc(p5.label)}人口${top}的${d.unit}</h2><ol>${topList.map(item).join('')}</ol>`;
    html += `<h2>${esc(p5.label)}人口${bottom}的${d.unit}</h2><ol>${bottomList.map(item).join('')}</ol>`;
  }
  if (level === 0) html += `<h2>各縣市人口地圖</h2>${links(d.children)}`;
  if (level === 1) html += `<h2>${esc(d.name)}各鄉鎮市區人口地圖</h2>${links(d.children)}`;
  if (level === 2) {
    const cc = code.slice(0, 5);
    const sib = Object.keys(towns).filter((t) => t.startsWith(cc) && t !== code).map((t) => ({ code: t, name: townShort(towns, t) }));
    html += `<h2>${esc(d.county)}其他鄉鎮市區</h2><p><a href="${esc(href(cc))}">${esc(d.county)}全部</a></p>${links(sib)}`;
  }
  html += `<p class="src">資料：內政部戶政司戶籍人口統計，更新至 ${esc(meta.endLabel)}。人口增減已扣除村里界線調整。網站內容採 CC BY 4.0 授權。</p>`;

  const crumbs = [{ name: NAME, code: '' }];
  if (level) crumbs.push({ name: meta.counties[code.slice(0, 5)].name, code: code.slice(0, 5) });
  if (level === 2) crumbs.push({ name: d.name, code });
  return { title, description, h1, html, crumbs, path: pathOf(meta, towns, code) };
}
