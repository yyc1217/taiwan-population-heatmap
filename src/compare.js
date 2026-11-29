// Comparison with neighbouring areas: adjacency, the +/− buttons and the comparison table.
import { geoCentroid } from 'd3-geo';
import { feature, neighbors } from 'topojson-client';
import { DIRS, MAX_VILLAGES, METRIC, TOOLS, ageRec, isAge, mainPart, val } from './constants.js';
import { size } from './map.js';
import { openSheet } from './sheet.js';
import { $, cache, ccOf, esc, fmtInt, fmtShare, fmtVal, metric, period, rocLabel, shownTowns, state, store, tl, tlCache } from './state.js';
import { curFrame, frameLabel, tlBase, tlRec } from './timeline.js';
import { hashOf } from './url.js';

// town adjacency (shared borders) and centroids from the national town map
export function nbInfo() {
  if (store.NB) return store.NB;
  const topo = cache.nation.topo;
  const geoms = topo.objects.pdmaptw.geometries;
  const nbs = neighbors(geoms);
  const feats = feature(topo, topo.objects.pdmaptw).features;
  const idx = {}, adj = {}, cent = {};
  geoms.forEach((g, i) => { idx[g.properties.code] = i; });
  geoms.forEach((g, i) => {
    adj[g.properties.code] = nbs[i].map((j) => geoms[j].properties.code);
    cent[g.properties.code] = geoCentroid(mainPart(feats[i]));
  });
  const ccent = {};
  for (const f of feature(topo, topo.objects.county).features) ccent[f.properties.code] = geoCentroid(mainPart(f));
  return (store.NB = { adj, cent, ccent });
}

// 8-way compass direction of a point seen from the primary area's centre
export function dirOf([lon, lat]) {
  const nb = nbInfo();
  const [lon0, lat0] = state.town ? nb.cent[state.town] : nb.ccent[state.county];
  const a = Math.atan2(lat - lat0, (lon - lon0) * Math.cos((lat0 * Math.PI) / 180));
  return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
}

export const shortTown = (t) => (ccOf(t) === state.county ? store.TOWNS[t].n.slice(3) : store.TOWNS[t].n);

export const dirOfTown = (t) => dirOf(nbInfo().cent[t]);

// the k-th layer (1-based) added in a direction
export function layerInfo() {
  const count = {};
  return state.layers.map((towns, i) => {
    const d = dirOfTown(towns[0]);
    count[d] = (count[d] ?? 0) + 1;
    return { i, d, k: count[d], towns, label: `${DIRS[d]}方第${count[d]}層`, names: towns.map(shortTown).join('、') };
  });
}

export const villagesIn = (towns) => towns.reduce((n, t) => n + (store.TOWNS[t]?.k ?? 0), 0);

export function buildCompareButtons() {
  const layer = $('cmp-layer');
  layer.innerHTML = '';
  if (store.cmpView) store.cmpView.buttons = [];
  if (!state.county || !store.cmpView || (tl.on && tl.playing)) return;
  const nb = nbInfo();
  const shown = shownTowns();
  const addable = new Map(); // direction -> towns bordering the shown area on that side
  for (const t of shown) for (const n of nb.adj[t] ?? []) {
    if (shown.has(n) || !store.TOWNS[n] || !store.META.villageCounties.includes(ccOf(n))) continue;
    const d = dirOfTown(n);
    if (!addable.has(d)) addable.set(d, []);
    if (!addable.get(d).includes(n)) addable.get(d).push(n);
  }
  const used = villagesIn([...shown]);
  const buttons = [];
  for (const [d, towns] of addable) {
    const desc = `${DIRS[d]}方（${towns.map(shortTown).join('、')}）`;
    const over = used + villagesIn(towns) > MAX_VILLAGES;
    buttons.push({
      kind: 'add', dir: d, text: '+', k: 0,
      title: over ? `${desc}：同時顯示的里太多，請先移除其他區域` : `加入比較：${desc}`,
      over,
      go: () => { store.pendingToast = `已加入：${desc}`; return [...state.layers, towns]; },
    });
  }
  const all = layerInfo();
  for (const L of all) {
    // removing a layer also removes the later layers on the same side, so nothing is left cut off
    const gone = all.filter((x) => x.d === L.d && x.k >= L.k);
    const what = gone.length > 1 ? `${DIRS[L.d]}方第${L.k}–${L.k + gone.length - 1}層` : L.label;
    const names = gone.map((x) => x.names).join('、');
    buttons.push({
      kind: 'remove', dir: L.d, text: `−${L.k}`, k: L.k,
      title: `移除比較：${what}（${names}）`,
      go: () => { store.pendingToast = `已移除：${what}（${names}）`; return state.layers.filter((_, i) => !gone.some((x) => x.i === i)); },
    });
  }
  for (const b of buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `cmp-btn ${b.kind}`;
    el.textContent = b.text;
    el.title = b.title;
    el.setAttribute('aria-label', b.title);
    el.disabled = !!b.over;
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
      location.hash = hashOf(state.town ?? state.county, b.go());
    });
    layer.appendChild(el);
    b.el = el;
  }
  store.cmpView.buttons = buttons;
  placeCompareButtons();
}

export const centreOf = (towns) => {
  const cs = towns.map((t) => nbInfo().cent[t]);
  return [cs.reduce((s, c) => s + c[0], 0) / cs.length, cs.reduce((s, c) => s + c[1], 0) / cs.length];
};

// fixed compass slots around the map edge (independent of zoom): each direction has its + and,
// next to it along the edge, the layers added on that side in order (−1, −2, …)
export function placeCompareButtons() {
  if (!store.cmpView?.buttons?.length) return;
  const [w, h] = size();
  const S = 34, GAP = 6, M = 6 + S / 2; // button size, spacing, margin to the edge
  const L = M, R = w - TOOLS - S / 2, T = M, B = h - M, CX = (L + R) / 2, CY = (T + B) / 2;
  // [x, y, step dx, step dy] per direction index (0 東, 1 東北, 2 北, 3 西北, 4 西, 5 西南, 6 南, 7 東南)
  const slot = [[R, CY, 0, 1], [R, T, -1, 0], [CX, T, 1, 0], [L, T, 1, 0], [L, CY, 0, 1], [L, B, 1, 0], [CX, B, 1, 0], [R, B, -1, 0]];
  const bySlot = {};
  for (const b of store.cmpView.buttons) (bySlot[b.dir] ??= []).push(b);
  for (const list of Object.values(bySlot)) list.sort((a, b) => a.k - b.k); // +, then −1, −2, …
  for (const [d, list] of Object.entries(bySlot)) {
    const [x0, y0, dx, dy] = slot[d];
    const centred = d % 2 === 0; // mid-edge slots spread both ways, corners step inward
    list.forEach((b, k) => {
      const off = centred ? (k - (list.length - 1) / 2) * (S + GAP) : k * (S + GAP);
      b.el.style.left = `${x0 + dx * off}px`;
      b.el.style.top = `${y0 + dy * off}px`;
    });
  }
}

 // playback state requested by the URL, applied once the data is loaded

// summed records for the comparison table: whole primary county, added groups, or towns
export function aggRec(towns, isCounty) {
  if (tl.on) {
    const sers = (isCounty ? Object.keys(store.TOWNS).filter((t) => t.startsWith(isCounty)) : towns).map((t) => tlCache.towns?.[t]).filter(Boolean);
    if (!sers.length) return null;
    const N = store.TLMETA.months.length;
    const sum = { i: 0, P: new Array(N).fill(0), S: new Array(N).fill(0), A: new Array(N).fill(0) };
    for (const se of sers) for (let k = 0; k < N; k++) { sum.P[k] += se.P[k] ?? 0; sum.S[k] += se.S[k]; sum.A[k] += se.A[k]; }
    const [m, q] = curFrame();
    return tlRec(sum, m, tlBase(sum, q));
  }
  if (isCounty) return store.META.counties[isCounty].v[state.period];
  const recs = towns.map((t) => store.TOWNS[t]?.v[state.period]).filter(Boolean);
  if (!recs.length) return null;
  const r = [0, 0, 0, 0, 0].map((_, j) => recs.reduce((s, x) => s + x[j], 0));
  return [...r, (r[1] - r[0] - r[4]) / r[0], r[3] / r[0]];
}

export function openCompare(keepScroll = false) {
  const units = [];
  if (state.town) for (const t of [state.town, ...state.extra]) units.push({ name: shortTown(t), towns: [t], rec: aggRec([t]) });
  else {
    units.push({ name: store.META.counties[state.county].name, county: state.county, rec: aggRec(null, state.county) });
    for (const L of layerInfo()) units.push({ name: L.label, detail: L.names, towns: L.towns, rec: aggRec(L.towns) });
  }
  const m = metric();
  if (isAge(m)) {
    // age structure: sum [population, 65+, 0–14] of the towns (or the county)
    const sumAge = (as) => (as.length ? [0, 1, 2].map((j) => as.reduce((t, a) => t + a[j], 0)) : null);
    const ageOf = (u) => ageRec(u.county ? store.META.counties[u.county].a : sumAge(u.towns.map((t) => store.TOWNS[t]?.a).filter(Boolean)));
    for (const u of units) u.rec = ageOf(u);
  }
  units.sort((a, b) => (val(b.rec, m) ?? -Infinity) - (val(a.rec, m) ?? -Infinity));
  const cols = isAge(m)
    ? [['總人口', (r) => fmtInt(r[0])], ['65歲以上', (r) => fmtInt(r[9])], ['65歲以上比例', (r) => fmtShare(r[7]), 'o'], ['0–14歲比例', (r) => fmtShare(r[8]), 'y']]
    : [['期初人口', (r) => fmtInt(r[0])], ['期末人口', (r) => fmtInt(r[1])], ['人口增加數', (r) => fmtVal(val(r, 'n'), 'n'), 'n'], ['人口增長率', (r) => fmtVal(val(r, 'g'), 'g'), 'g'], ['社會增加數', (r) => fmtVal(val(r, 'c'), 'c'), 'c'], ['社會增加率', (r) => fmtVal(val(r, 's'), 's'), 's'], ['自然增加數', (r) => fmtVal(val(r, 'z'), 'z'), 'z'], ['自然增加率', (r) => fmtVal(val(r, 'x'), 'x'), 'x']];
  const when = isAge(m) ? `資料時間 ${store.META.age.label}` : tl.on ? frameLabel(curFrame()).join(' ') : `${period().label}（${rocLabel(period().start)} → ${rocLabel(period().end)}）`;
  openSheet(`<h2>比較表</h2><div class="sub">${esc(when)}・依${METRIC[m]}排序</div>
    <div class="cmp-table"><table><thead><tr><th>區域</th>${cols.map(([h, , k]) => `<th${k === m ? ' class="on"' : ''}>${h}</th>`).join('')}</tr></thead>
    <tbody>${units.map((u) => `<tr><th>${esc(u.name)}${u.detail ? `<small>${esc(u.detail)}</small>` : ''}</th>${cols.map(([, f, k]) => `<td${k === m ? ' class="on"' : ''}>${u.rec ? f(u.rec) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">${state.town ? '各鄉鎮市區的合計。' : '縣市為全縣合計；加入的鄰近區域每一層為該層各區合計。'}數字由各鄉鎮市區資料加總，與地圖色階無關。</p>`, keepScroll);
}
