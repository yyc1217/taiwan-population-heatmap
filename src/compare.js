// Comparison with neighbouring areas: adjacency, the +/− buttons and the comparison table.
import { geoCentroid } from 'd3-geo';
import { feature, neighbors } from 'topojson-client';
import { MAX_VILLAGES, METRIC, TOOLS, ageRec, isAge, isHouse, isYearly, mainPart, val } from './constants.js';
import { size } from './map.js';
import { openSheet } from './sheet.js';
import { $, ageChange, cache, ccOf, esc, fmtInt, fmtPts, fmtShare, fmtVal, metric, metricLabel, period, rocLabel, shownTowns, state, store, tl, tlCache } from './state.js';
import { curFrame, frameLabel, tlBase, tlRec } from './timeline.js';
import { navigate, urlOf } from './url.js';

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
    return { i, d, k: count[d], towns, names: towns.map(shortTown).join('、') };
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
    const desc = towns.map(shortTown).join('、');
    const over = used + villagesIn(towns) > MAX_VILLAGES;
    buttons.push({
      kind: 'add', dir: d, text: '+', k: 0,
      title: over ? `${desc}：同時顯示的里太多，請先移除其他區域` : `加入比較：${desc}`,
      over,
      go: () => { store.pendingToast = `已加入：${desc}`; return [...state.layers, towns]; },
    });
  }
  // one − per direction: it takes back the outermost layer added on that side
  const outer = new Map();
  for (const L of layerInfo()) outer.set(L.d, L); // later layers overwrite earlier ones
  for (const L of outer.values()) {
    buttons.push({
      kind: 'remove', dir: L.d, text: '−', k: 1,
      title: `移除比較：${L.names}`,
      go: () => { store.pendingToast = `已移除：${L.names}`; return state.layers.filter((_, i) => i !== L.i); },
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
      navigate(urlOf(state.town ?? state.county, b.go()));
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
// once something was added on that side, a − next to it
export function placeCompareButtons() {
  if (!store.cmpView?.buttons?.length) return;
  const [w, h] = size();
  const S = 34, GAP = 6, M = 6 + S / 2; // button size, spacing, margin to the edge
  const L = M, R = w - TOOLS - S / 2, T = M, B = h - M, CX = (L + R) / 2, CY = (T + B) / 2;
  // [x, y, step dx, step dy] per direction index (0 東, 1 東北, 2 北, 3 西北, 4 西, 5 西南, 6 南, 7 東南)
  const slot = [[R, CY, 0, 1], [R, T, -1, 0], [CX, T, 1, 0], [L, T, 1, 0], [L, CY, 0, 1], [L, B, 1, 0], [CX, B, 1, 0], [R, B, -1, 0]];
  const bySlot = {};
  for (const b of store.cmpView.buttons) (bySlot[b.dir] ??= []).push(b);
  for (const list of Object.values(bySlot)) list.sort((a, b) => a.k - b.k); // +, then −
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

// summed records for the comparison table: whole primary county, added groups, or towns
export function aggRec(towns, isCounty) {
  if (tl.on) {
    const sers = (isCounty ? Object.keys(store.TOWNS).filter((t) => t.startsWith(isCounty)) : towns).map((t) => tlCache.towns?.[t]).filter(Boolean);
    if (!sers.length) return null;
    const N = store.TLMETA.months.length;
    const z = () => new Array(N).fill(0);
    const sum = { i: 0, P: z(), S: z(), A: z(), B: z(), D: z() };
    for (const se of sers) for (let k = 0; k < N; k++) {
      sum.P[k] += se.P[k] ?? 0; sum.S[k] += se.S[k]; sum.A[k] += se.A[k]; sum.B[k] += se.B[k]; sum.D[k] += se.D[k];
    }
    const [m, q] = curFrame();
    return tlRec(sum, m, tlBase(sum, q));
  }
  if (isCounty) return store.META.counties[isCounty].v[state.period];
  const recs = towns.map((t) => store.TOWNS[t]?.v[state.period]).filter(Boolean);
  if (!recs.length) return null;
  if (recs.length === 1) return recs[0]; // one town: its own record (with its general fertility rate)
  const add = (j) => recs.reduce((s, x) => s + (x[j] ?? 0), 0);
  const r = [0, 1, 2, 3, 4].map(add);
  const born = add(7), died = add(9);
  const p = period();
  const years = ((+p.end.slice(0, -2) - +p.start.slice(0, -2)) * 12 + (+p.end.slice(-2) - +p.start.slice(-2))) / 12;
  return [...r, (r[1] - r[0] - r[4]) / r[0], r[3] / r[0], born, (born * 1000) / r[0] / years, died];
}

export function openCompare(keepScroll = false) {
  const units = [];
  if (state.town) for (const t of [state.town, ...state.extra]) units.push({ name: shortTown(t), towns: [t], rec: aggRec([t]) });
  else {
    units.push({ name: store.META.counties[state.county].name, county: state.county, rec: aggRec(null, state.county) });
    for (const L of layerInfo()) units.push({ name: L.names, towns: L.towns, rec: aggRec(L.towns) });
  }
  const m = metric();
  if (isYearly(m)) {
    // age structure / households: sum [population, 65+, 0–14, households (, boundary changes)] of the
    // towns (or the county), now and at the base; households unknown anywhere make the sum unknown
    const sumAge = (as) => {
      if (!as.length) return null;
      const out = [0, 1, 2].map((j) => as.reduce((t, a) => t + a[j], 0));
      out.push(as.some((a) => a[3] == null) ? null : as.reduce((t, a) => t + a[3], 0));
      out.push(as.reduce((t, a) => t + (a[4] ?? 0), 0)); // women 15–49
      out.push(as.length === 1 ? as[0][5] : null); // the median age of a sum is unknown
      if (as.every((a) => a.length > 6)) out.push(as.reduce((t, a) => t + a[6], 0));
      return out;
    };
    const townsOf = (u) => (u.county ? Object.keys(store.TOWNS).filter((t) => t.startsWith(u.county)) : u.towns);
    for (const u of units) {
      if (tl.on) {
        const ks = store.TLMETA.ageMonths, [fm, q] = curFrame();
        const i = ks.indexOf(fm), b = tl.mode === 'cum' ? 0 : ks.indexOf(q);
        const sers = townsOf(u).map((t) => tlCache['age:towns']?.[t]).filter(Boolean);
        u.rec = i < 0 || b < 0 ? null : ageRec(sumAge(sers.map((x) => x[i]).filter(Boolean)), sumAge(sers.map((x) => x[b]).filter(Boolean)));
      } else {
        const src = u.county ? [store.META.counties[u.county]] : u.towns.map((t) => store.TOWNS[t]);
        const now = sumAge(src.map((d) => d?.a).filter(Boolean));
        u.rec = ageChange() ? ageRec(now, sumAge(src.map((d) => d?.ah?.[state.period]).filter(Boolean))) : ageRec(now);
      }
    }
  }
  units.sort((a, b) => (val(b.rec, m) ?? -Infinity) - (val(a.rec, m) ?? -Infinity));
  const cols = isHouse(m) && ageChange()
    ? [['戶數', (r) => (r[37] == null ? '—' : `${fmtInt(r[37])} → ${fmtInt(r[36])}`)], ['戶數增加數', (r) => fmtVal(r[33], 'hn'), 'hn'], ['戶數增加率', (r) => fmtVal(r[34], 'hg'), 'hg'], ['每戶人數變化', (r) => fmtVal(r[35], 'hp'), 'hp']]
    : isHouse(m)
    ? [['總人口', (r) => fmtInt(r[1])], ['戶數', (r) => fmtInt(r[36])], ['平均每戶人數', (r) => fmtVal(r[35], 'hp'), 'hp']]
    : isAge(m) && ageChange()
    ? [['65歲以上變化', (r) => fmtPts(r[11]), 'o'], ['15–64歲變化', (r) => fmtPts(r[19]), 'w'], ['0–14歲變化', (r) => fmtPts(r[12]), 'y'], ['扶養比變化', (r) => fmtPts(r[23]), 'd'], ['老化指數變化', (r) => fmtVal(r[40], 'ai'), 'ai'], ['年齡中位數變化', (r) => fmtVal(r[43], 'ma'), 'ma']]
    : isAge(m)
    ? [['總人口', (r) => fmtInt(r[0])], ['65歲以上', (r) => fmtInt(r[13])], ['65歲以上比例', (r) => fmtShare(r[11]), 'o'], ['15–64歲比例', (r) => fmtShare(r[19]), 'w'], ['0–14歲比例', (r) => fmtShare(r[12]), 'y'], ['扶養比', (r) => fmtShare(r[23]), 'd'], ['老化指數', (r) => fmtVal(r[40], 'ai'), 'ai'], ['年齡中位數', (r) => fmtVal(r[43], 'ma'), 'ma']]
    : state.kind === 'b'
    ? [['期初人口', (r) => fmtInt(r[0])], [metricLabel('b'), (r) => fmtVal(val(r, 'b'), 'b'), 'b'], ['出生率', (r) => fmtVal(r[8], 'br'), 'br'], ['一般生育率', (r) => fmtVal(val(r, 'gf'), 'gf'), 'gf'], ['死亡數', (r) => fmtInt(r[9])], ['自然增加數', (r) => fmtVal(val(r, 'z'), 'z'), 'z']]
    : [['期初人口', (r) => fmtInt(r[0])], ['期末人口', (r) => fmtInt(r[1])], ['人口增加數', (r) => fmtVal(val(r, 'n'), 'n'), 'n'], ['人口增長率', (r) => fmtVal(val(r, 'g'), 'g'), 'g'], ['社會增加數', (r) => fmtVal(val(r, 'c'), 'c'), 'c'], ['社會增加率', (r) => fmtVal(val(r, 's'), 's'), 's'], ['自然增加數', (r) => fmtVal(val(r, 'z'), 'z'), 'z'], ['自然增加率', (r) => fmtVal(val(r, 'x'), 'x'), 'x']];
  const when = isYearly(m) && !ageChange() ? `資料時間 ${store.META.age.label}` : tl.on ? frameLabel(curFrame()).join(' ') : `${period().label}（${rocLabel(period().start)} → ${rocLabel(period().end)}）`;
  openSheet(`<h2>比較表</h2><div class="sub">${esc(when)}・依${metricLabel(m)}排序</div>
    <div class="cmp-table"><table><thead><tr><th>區域</th>${cols.map(([h, , k]) => `<th${k === m ? ' class="on"' : ''}>${h}</th>`).join('')}</tr></thead>
    <tbody>${units.map((u) => `<tr><th>${esc(u.name)}${u.detail ? `<small>${esc(u.detail)}</small>` : ''}</th>${cols.map(([, f, k]) => `<td${k === m ? ' class="on"' : ''}>${u.rec ? f(u.rec) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">${state.town ? '各鄉鎮市區的合計。' : '縣市為全縣合計；每次加入的鄰近區域為一列，數字為該列各區合計。'}數字由各鄉鎮市區資料加總，與地圖色階無關。</p>`, keepScroll);
}
