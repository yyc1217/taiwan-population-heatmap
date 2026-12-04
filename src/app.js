// Controls, navigation and start-up.
import { zoomIdentity } from 'd3-zoom';
import { layerInfo, openCompare } from './compare.js';
import { METRIC, hasLevel, yearlyKind } from './constants.js';
import { draw, drawHighlight, placeLabels, svg, zoomer } from './map.js';
import { placeSheet, recolor, tlClose, tlOpen, tlPlay, tlStop, updateFrameUI } from './playback.js';
import { townNameOf } from './records.js';
import { closeSheet, openAbout, openList, selectArea } from './sheet.js';
import { $, base, cache, comparing, esc, getJSON, involvedCounties, metric, period, state, store, tl } from './state.js';
import { curFrame, ensureTimeline, tlFrames } from './timeline.js';
import { nav, navigate, readUrl, urlOf, writeUrl } from './url.js';
import { placeText } from './summary.js';
import { openExport } from './export.js';
import { SITE } from './places.js';

export function syncControls() {
  for (const [id, key] of [['seg-kind', 'kind'], ['seg-unit', 'unit'], ['seg-base', 'base']]) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === state[key]));
  }
  const ageMode = yearlyKind(state.kind); // 年齡結構 and 戶數 come from the yearly data
  const houseMode = state.kind === 'h';
  // "最新" shows the latest level (shares, people per household); a period shows how much it changed
  $('sel-period').innerHTML = (ageMode && hasLevel(metric()) ? [`<option value="L">最新（${esc(store.META.age.label)}）</option>`] : [])
    .concat(store.META.periods.map((p, i) => `<option value="${i}">${esc(p.label)}${ageMode ? '變化' : ''}</option>`)).join('');
  $('sel-period').value = ageMode && state.ageLatest ? 'L' : String(state.period);
  $('wrap-period').hidden = tl.on;
  $('btn-play').hidden = tl.on || (ageMode && state.ageLatest);
  // the age structure is only known once a year: no monthly playback
  $('seg-tlstep').hidden = ageMode || metric() === 'gf'; // yearly data only: no monthly playback
  $('seg-unit').querySelector('[data-v="n"]').textContent = houseMode ? '增加數' : ageMode ? '65歲以上' : '人數';
  $('seg-unit').querySelector('[data-v="r"]').textContent = houseMode ? '增加率' : ageMode ? '0–14歲' : '比率';
  $('seg-unit').querySelector('[data-v="w"]').hidden = state.kind !== 'a'; // 15–64歲 and 扶養比: age structure only
  $('seg-unit').querySelector('[data-v="d"]').hidden = state.kind !== 'a';
  $('seg-unit').querySelector('[data-v="p"]').hidden = !houseMode; // 每戶人數: households only
  $('seg-unit').querySelector('[data-v="f"]').hidden = state.kind !== 'b'; // 一般生育率: births only
  $('seg-unit').hidden = state.kind === 'a'; // 年齡 picks its metric from a menu
  $('wrap-age').hidden = state.kind !== 'a';
  if (state.kind === 'a') $('sel-age').value = state.unit;
  $('timeline').hidden = !tl.on;
  $('frame-label').hidden = !tl.on;
  for (const [id, key] of [['seg-tlmode', 'mode'], ['seg-tlstep', 'step'], ['seg-tlspeed', 'speed']]) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === String(tl[key])));
  }
  $('seg-base').hidden = !state.county;
  $('seg-base').querySelector('[data-v="county"]').hidden = comparing();
  $('seg-base').querySelector('[data-v="town"]').hidden = !state.town || comparing();
  $('seg-base').querySelector('[data-v="compare"]').hidden = !comparing();
  for (const b of $('seg-base').querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === base()));
  $('btn-cmp').hidden = !comparing();
  $('wrap-county').hidden = !!state.county;
  $('sel-county').value = '';
  $('wrap-town').hidden = !state.county;
  if (state.county) {
    const towns = Object.keys(store.TOWNS).filter((t) => t.startsWith(state.county)).sort();
    $('sel-town').innerHTML = `<option value="">選擇鄉鎮市區…</option>${towns.map((t) => `<option value="${t}">${esc(store.TOWNS[t].n.slice(3))}</option>`).join('')}`;
    $('sel-town').value = state.town ?? '';
  }
  const c = $('crumbs');
  const cname = state.county ? store.META.counties[state.county].name : '';
  if (!state.county) {
    c.innerHTML = `<span class="cur">台灣人口熱圖</span>`;
  } else if (!state.town) {
    c.innerHTML = `<a href="${urlOf()}">全國</a><span class="sep">›</span><span class="cur">${esc(cname)}</span>`;
  } else {
    c.innerHTML = `<a href="${urlOf()}">全國</a><span class="sep">›</span><a href="${urlOf(state.county)}">${esc(cname)}</a><span class="sep">›</span><span class="cur">${esc(townNameOf(state.town).slice(3))}</span>`;
  }
  if (comparing()) {
    const txt = layerInfo().map((L) => L.names).join('、');
    c.innerHTML += `<span class="plus" title="${esc(txt)}">＋${esc(txt)}</span>`;
  }
  const where = state.town ? `${townNameOf(state.town)}各里` : state.county ? `${cname}各里` : '全國鄉鎮市區';
  svg.attr('aria-label', `${where}${METRIC[metric()]}熱圖，${period().label}`);
}

export async function go() {
  readUrl();
  $('loading').hidden = false;
  try {
    if (state.county) {
      await Promise.all(involvedCounties().filter((cc) => !cache[cc]).map(async (cc) => {
        const [geo, data] = await Promise.all([getJSON(`geo/village-${cc}.json`), getJSON(`data/village/${cc}.json`)]);
        cache[cc] = { geo, data };
      }));
    }
    if (store.pendingTl || tl.on) await ensureTimeline();
  } catch (e) {
    $('loading').textContent = `載入失敗：${e.message}`;
    return;
  }
  $('loading').hidden = true;
  // the URL says whether playback is open (and at which frame); it opens paused
  if ((yearlyKind(state.kind) || metric() === 'gf') && store.pendingTl) store.pendingTl.step = 'year'; // yearly data plays by year
  if (store.pendingTl) {
    // navigating while playing keeps playing; a shared link opens paused at its frame
    const same = tl.playing && store.pendingTl.mode === tl.mode && store.pendingTl.step === tl.step;
    if (!same) {
      if (tl.playing) tlStop();
      Object.assign(tl, store.pendingTl, { on: true });
      tl.frame = Math.min(tl.frame, tlFrames().length - 1);
    }
  } else if (tl.on) {
    tl.on = false; // before tlStop(), which would otherwise write the playback back into the URL
    tlStop();
    $('frame-label').hidden = true;
    placeSheet();
  }
  state.selected = null;
  $('sheet').hidden = true;
  syncControls();
  writeUrl();
  describePlace();
  store.transform = zoomIdentity;
  svg.call(zoomer.transform, zoomIdentity);
  draw();
  if (tl.on) updateFrameUI();
  if (store.pendingToast) { showToast(store.pendingToast); store.pendingToast = null; }
}

// title, description, canonical link and the written summary of the place on screen
// (the static page of each place carries the same, written by scripts/build_pages.mjs)
function describePlace() {
  const code = state.town ?? state.county ?? '';
  const t = placeText(store.META, store.TOWNS, state.county ? cache[state.county]?.data : null, code, (c) => urlOf(c, [], true));
  document.title = t.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', t.description);
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', SITE + t.path);
  $('summary').innerHTML = t.html;
}

export let toastTimer;

export function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

export function rerender() {
  syncControls();
  writeUrl();
  draw();
  if (!$('sheet').hidden) {
    if (state.selected) selectArea(state.selected);
    else if ($('sheet-body').querySelector('.rank')) openList();
    else if ($('sheet-body').querySelector('.cmp-table')) openCompare();
  }
}

export async function init() {
  [store.META, store.TOWNS, cache.nation] = await Promise.all([getJSON('data/meta.json'), getJSON('data/towns.json'), getJSON('geo/towns.json')]);
  // default period: 近 5 年 (falls back to the first period if the data is too short)
  state.period = Math.max(0, store.META.periods.findIndex((p) => p.id === '5y'));
  $('sel-period').innerHTML = store.META.periods.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join('');

  // a theme (kind) or one of its metrics (unit) was picked
  const choose = (key, v) => {
      if (!v || v === state[key]) return;
      if (key === 'kind' && yearlyKind(v)) {
        // 年齡結構 and 戶數 open on the change over the last 5 years
        state.ageLatest = false;
        state.period = Math.max(0, store.META.periods.findIndex((p) => p.id === '5y'));
      }
      state[key] = v;
      if (['w', 'd', 'i', 'm'].includes(state.unit) && state.kind !== 'a') state.unit = 'n'; // ages only
      if (state.unit === 'p' && state.kind !== 'h') state.unit = 'n'; // households only
      if (state.unit === 'f' && state.kind !== 'b') state.unit = 'n'; // births only
      if (!hasLevel(metric())) state.ageLatest = false; // household changes have no "latest"
      // yearly themes play by year only, and need their yearly data
      if ((yearlyKind(state.kind) || metric() === 'gf') && tl.on) {
        // the age structure plays by year only, and needs its yearly data
        tlStop();
        tl.step = 'year';
        tl.frame = Math.min(tl.frame, tlFrames().length - 1);
        ensureTimeline().then(rerender);
        return;
      }
      rerender();
  };
  for (const [id, key] of [['seg-kind', 'kind'], ['seg-unit', 'unit']]) {
    $(id).addEventListener('click', (e) => choose(key, e.target.closest('button')?.dataset.v));
  }
  // 年齡 has six metrics: a menu instead of buttons
  $('sel-age').innerHTML = [['n', '65歲以上比例'], ['w', '15–64歲比例'], ['r', '0–14歲比例'], ['d', '扶養比'], ['i', '老化指數'], ['m', '年齡中位數']]
    .map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
  $('sel-age').addEventListener('change', (e) => choose('unit', e.target.value));
  $('seg-base').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (v && v !== state.base) { state.base = v; rerender(); }
  });
  // county picker: north to south, roughly as people list them
  const ORDER = ['63000', '65000', '10017', '68000', '10004', '10018', '10005', '66000', '10007', '10008', '10009', '10010', '10020', '67000', '64000', '10013', '10002', '10015', '10014', '10016', '09020', '09007'];
  const ccs = [...ORDER.filter((c) => store.META.villageCounties.includes(c)), ...store.META.villageCounties.filter((c) => !ORDER.includes(c))];
  $('sel-county').innerHTML = `<option value="">選擇縣市…</option>${ccs.map((c) => `<option value="${c}">${esc(store.META.counties[c].name)}</option>`).join('')}`;
  $('sel-county').addEventListener('change', (e) => { if (e.target.value) navigate(urlOf(e.target.value)); });
  $('sel-town').addEventListener('change', (e) => { navigate(urlOf(e.target.value || state.county)); });
  $('sel-period').addEventListener('change', (e) => {
    state.ageLatest = e.target.value === 'L';
    if (!state.ageLatest) state.period = +e.target.value;
    rerender();
  });
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet-body').addEventListener('click', (e) => {
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) { navigate(urlOf(goBtn.dataset.go)); return; }
    const li = e.target.closest('li[data-code]');
    if (li) {
      selectArea(li.dataset.code);
      return;
    }
    const s = e.target.closest('#seg-sort button');
    if (s) { state.sort = s.dataset.v; openList(); }
  });
  const syncLabelsBtn = () => {
    $('btn-labels').setAttribute('aria-pressed', String(state.labels));
    $('btn-labels').setAttribute('aria-label', state.labels ? '隱藏地名' : '顯示地名');
  };
  syncLabelsBtn();
  $('btn-labels').addEventListener('click', () => {
    state.labels = !state.labels;
    try { localStorage.setItem('labels', state.labels ? '1' : '0'); } catch {}
    syncLabelsBtn();
    placeLabels();
  });
  $('btn-play').addEventListener('click', tlOpen);
  $('tl-close').addEventListener('click', tlClose);
  $('tl-export').addEventListener('click', openExport);
  // the legend's "fade small villages" box (the legend is redrawn, so listen on the container)
  $('legend').addEventListener('change', (e) => {
    if (e.target.id !== 'fade-toggle') return;
    state.fade = e.target.checked;
    if (tl.on) { recolor(); writeUrl(); } else rerender();
  });
  $('tl-toggle').addEventListener('click', () => (tl.playing ? tlStop() : tlPlay()));
  $('tl-slider').addEventListener('input', (e) => {
    tl.frame = +e.target.value; // read before tlStop(), which redraws the slider from tl.frame
    tlStop();
    recolor();
  });
  $('seg-tlmode').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (v && v !== tl.mode) { tl.mode = v; syncControls(); recolor(); }
  });
  $('seg-tlstep').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (!v || v === tl.step) return;
    const month = curFrame()[0]; // stay at (about) the same point in time
    tl.step = v;
    const frames = tlFrames();
    const j = frames.findIndex(([k]) => k >= month);
    tl.frame = j < 0 ? frames.length - 1 : j;
    syncControls();
    recolor();
  });
  $('seg-tlspeed').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (v) { tl.speed = +v; syncControls(); }
  });
  $('btn-list').addEventListener('click', () => { state.selected = null; drawHighlight(); openList(); });
  $('btn-cmp').addEventListener('click', async () => {
    state.selected = null;
    drawHighlight();
    if (tl.on) await ensureTimeline();
    openCompare();
  });
  $('btn-about').addEventListener('click', openAbout);
  $('btn-zoom-in').addEventListener('click', () => svg.call(zoomer.scaleBy, 1.6));
  $('btn-zoom-out').addEventListener('click', () => svg.call(zoomer.scaleBy, 1 / 1.6));
  $('btn-zoom-reset').addEventListener('click', () => svg.call(zoomer.transform, zoomIdentity));
  svg.on('click', () => { if (state.selected) closeSheet(); });
  nav.go = go;
  addEventListener('popstate', go);
  addEventListener('hashchange', go); // the preview routes by hash
  // links inside the app (breadcrumbs, the summary) navigate without reloading the page
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || a.target || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    if (!a.closest('#crumbs, #summary')) return;
    e.preventDefault();
    navigate(a.getAttribute('href'));
    if (a.closest('#summary')) scrollTo({ top: 0, behavior: 'smooth' });
  });
  let t;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(draw, 150); });
  await go();
}
