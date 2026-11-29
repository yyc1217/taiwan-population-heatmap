import './style.css';
import { select } from 'd3-selection';
import { zoom as d3zoom, zoomIdentity } from 'd3-zoom';
import { geoArea, geoCentroid, geoMercator, geoPath } from 'd3-geo';
import { interpolateLab, piecewise } from 'd3-interpolate';
import { feature, merge, mesh, neighbors } from 'topojson-client';

// ---------- constants ----------
const F = { ps: 0, pe: 1, nat: 2, soc: 3, adj: 4, g: 5, s: 6 };
const METRIC = { n: '人口增加數', g: '人口增長率', c: '社會增加數', s: '社會增加率', z: '自然增加數', x: '自然增加率', o: '65歲以上人口比例', y: '0–14歲人口比例' };
// kind × unit -> metric; for the age structure (a) the "unit" picks the age group
const METRIC_OF = { p: { n: 'n', r: 'g' }, s: { n: 'c', r: 's' }, z: { n: 'z', r: 'x' }, a: { n: 'o', r: 'y' } };
const isCount = (m) => m === 'n' || m === 'c' || m === 'z';
const isAge = (m) => m === 'o' || m === 'y';
// value of metric m for a packed record [ps, pe, nat, soc, adj, g, s] (age records: see ageRec)
// z / x: natural increase (births − deaths, rec[2]) and its rate
const val = (rec, m) => {
  if (rec == null) return null;
  switch (m) {
    case 'n': return rec[1] - rec[0] - rec[4];
    case 'c': return rec[3];
    case 'z': return rec[2];
    case 'x': return rec[2] / rec[0];
    case 'o': return rec[7];
    case 'y': return rec[8];
    default: return rec[F[m]];
  }
};
// age record from [population, 65+, 0–14]: shaped like a period record so lists and ranks work
const ageRec = (a) => (a && a[0] > 0 ? [a[0], a[0], 0, 0, 0, 0, 0, a[1] / a[0], a[2] / a[0], a[1], a[2]] : null);
const INSETS = { '09007': '連江縣', '09020': '金門縣' };
const IN_MAIN = new Set(['09020060']); // 烏坵鄉 sits far from Kinmen; draw it in place on the main map
const inInset = (code) => !IN_MAIN.has(code) && INSETS[code.slice(0, 5)];
// Far-off towns drawn in an inset box on a county map
const COUNTY_INSETS = { '09020': { town: '09020060', label: '烏坵鄉' } };
const isVillageCode = (code) => /^\d+$/.test(code);

// the largest polygon of a (Multi)Polygon feature, for label placement
function mainPart(f) {
  if (f.geometry?.type !== 'MultiPolygon') return f;
  let best = null, area = -1;
  for (const coords of f.geometry.coordinates) {
    const g = { type: 'Feature', geometry: { type: 'Polygon', coordinates: coords } };
    const a = geoArea(g);
    if (a > area) { area = a; best = g; }
  }
  return best;
}

// polygons to fit the view to: village polygons within 1.5° of the county's median centre,
// so a remote islet (釣魚臺 in 頭城鎮大溪里) does not shrink the whole county
function fitShape(features) {
  const polys = [];
  for (const f of features) {
    if (!isVillageCode(f.properties.code) || !f.geometry) continue;
    const parts = f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : [];
    for (const c of parts) {
      const g = { type: 'Feature', geometry: { type: 'Polygon', coordinates: c } };
      polys.push({ g, c: geoCentroid(g) });
    }
  }
  const med = (i) => polys.map((p) => p.c[i]).sort((a, b) => a - b)[polys.length >> 1];
  const [mx, my] = [med(0), med(1)];
  return { type: 'FeatureCollection', features: polys.filter((p) => Math.hypot(p.c[0] - mx, p.c[1] - my) < 1.5).map((p) => p.g) };
}

// Taiwan main island + Penghu + Green Island / Orchid Island
const MAIN_EXTENT = { type: 'MultiPoint', coordinates: [[119.3, 21.88], [122.05, 25.32]] };

// Diverging blue <-> red, neutral gray midpoint; equal steps per arm.
// Extremes are darkest; near-zero recedes to the light surface.
const RAMPS = {
  cold: ['#0e3d7e', '#1b64be', '#338ced', '#84b9f3', '#cce3fd'],
  mid: '#efefef',
  hot: ['#fdd5cf', '#f59a8a', '#e5574a', '#c0302a', '#7f1d1d'],
};

// ---------- state ----------
const state = {
  county: null, // null = national view, else county code e.g. "68000"
  town: null, // town code e.g. "68000020" when viewing one town's villages
  layers: [], // comparison layers in the order added: each one [+] tap = a list of town codes
  extra: [], // all compared towns (layers flattened)
  kind: 'p', // p: 人口, s: 社會
  unit: 'n', // n: 人數, r: 比率
  period: 0,
  base: 'national', // national | county | town — national by default so every county shares one colour scale
  selected: null,
  sort: 'desc',
  labels: true, // show county / town / village names on the map
};
// remember the name toggle per viewer; storage may be unavailable (private mode etc.)
try { if (localStorage.getItem('labels') === '0') state.labels = false; } catch {}
// playback: 累計 (cum, change since the first month) or 當期 (step, change since the previous frame)
const tl = { on: false, mode: 'cum', step: 'year', speed: 1, frame: 0, playing: false, timer: null };
let META, TOWNS, TLMETA = null;
const cache = {};
const tlCache = {}; // decoded monthly series: 'towns' (national) or county code -> {code: {i, P, S, A}}
const scaleCache = {};
let transform = zoomIdentity;
let currentFeatures = [];
let pendingToast = null; // message shown after a +/- navigation
let cmpView = null; // projection and +/- button groups of the last draw (for placing buttons on zoom)
const MAX_VILLAGES = 2500; // cap on villages drawn at once while comparing

// ---------- dom ----------
const $ = (id) => document.getElementById(id);
const svg = select('#map');
// hatch pattern for "no data", so it never reads as a near-zero gray
svg.append('defs').html(`<pattern id="nodata" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
  <rect width="6" height="6" class="nd-bg"/><line x1="0" y1="0" x2="0" y2="6" class="nd-ln"/></pattern>`);
const root = svg.append('g');
const gAreas = root.append('g');
const gOutline = root.append('g');
const gHl = root.append('g');
const gInsetFrames = root.append('g');
const gLabels = svg.append('g');
const tooltip = $('tooltip');

const zoomer = d3zoom()
  .scaleExtent([1, 16])
  .clickDistance(8)
  .on('zoom', (ev) => {
    transform = ev.transform;
    root.attr('transform', transform);
    placeLabels();
    placeCompareButtons();
  });
svg.call(zoomer).on('dblclick.zoom', null);

// ---------- helpers ----------
const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`);
const fmtInt = (v) => (v == null ? '—' : v.toLocaleString('zh-TW'));
const fmtDelta = (v) => {
  if (v == null) return '—';
  const r = Math.round(v);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toLocaleString('zh-TW')}`;
};
const period = () => META.periods[state.period];
const metric = () => METRIC_OF[state.kind][state.unit];
const fmtShare = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const fmtVal = (v, m = metric()) => (isAge(m) ? fmtShare(v) : isCount(m) ? fmtDelta(v) : fmtPct(v));
// legend limits are rounded, so print them without a trailing ".0"
const fmtLimit = (v, m = metric()) => (isAge(m) ? `${Math.round(v * 100)}%` : isCount(m) ? fmtDelta(v) : fmtPct(v).replace('.0%', '%'));
const rocLabel = (ym) => `${+ym.slice(0, -2)}年${+ym.slice(-2)}月`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const townOf = (code) => code.slice(0, 8);
const ccOf = (code) => code.slice(0, 5);
const comparing = () => !!state.county && state.extra.length > 0;
// colour-scale baseline in effect: while comparing, county/town baselines become the compared area
function base() {
  const b = state.base;
  if (comparing()) return b === 'national' ? 'national' : 'compare';
  if (b === 'compare') return 'county';
  if (b === 'town' && !state.town) return 'county';
  return b;
}
// counties whose villages are on screen, and the towns shown
const involvedCounties = () => [...new Set([state.county, ...state.extra.map(ccOf)])];
function shownTowns() {
  const s = new Set(state.extra);
  if (state.town) s.add(state.town);
  else for (const t of Object.keys(TOWNS)) if (t.startsWith(state.county)) s.add(t);
  return s;
}
const dataOf = (code) => cache[ccOf(code)]?.data[code];
// villages on screen (county / town views), as [code, data]
function shownVillages() {
  const towns = shownTowns();
  const out = [];
  for (const cc of involvedCounties()) for (const [c, d] of Object.entries(cache[cc]?.data ?? {})) if (towns.has(townOf(c))) out.push([c, d]);
  return out;
}

// 5th / 95th percentile, as build_data.py computes them for the national and county scales
function pct(vals, q) {
  if (!vals.length) return 0;
  const i = (vals.length - 1) * q, lo = Math.floor(i), hi = Math.min(lo + 1, vals.length - 1);
  return vals[lo] + (vals[hi] - vals[lo]) * (i - lo);
}

function currentScale() {
  if (isAge(metric())) return ageScale();
  if (tl.on) return tlScale();
  const pid = period().id;
  if (!state.county) return META.scales.town[pid][metric()];
  if (base() === 'town' || base() === 'compare') {
    const m = metric();
    const vals = shownVillages()
      .filter(([, d]) => d.v[state.period] && d.v[state.period][0] >= 200)
      .map(([, d]) => val(d.v[state.period], m))
      .sort((a, b) => a - b);
    return { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
  }
  const key = base() === 'national' ? 'national' : state.county;
  return META.scales.village[key][pid][metric()];
}

// age shares: national scales are precomputed, county / town / compared areas computed here
function ageScale() {
  const m = metric();
  if (!state.county) return META.age.scales.town[m];
  if (base() === 'national') return META.age.scales.village[m];
  const list = base() === 'county' ? Object.values(cache[state.county].data) : shownVillages().map(([, d]) => d);
  const vals = list.filter((d) => d.a && d.a[0] >= 200).map((d) => (m === 'o' ? d.a[1] : d.a[2]) / d.a[0]).sort((a, b) => a - b);
  return { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
}

// round a positive limit up to an easy-to-read value: 352 -> 400, 5,927 -> 6,000, 12.5% -> 15%
function niceCeil(x) {
  if (!(x > 0)) return x;
  const mag = 10 ** Math.floor(Math.log10(x));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * mag >= x * (1 - 1e-9));
  return step * mag;
}

function colorFn() {
  const r = RAMPS;
  const coldI = piecewise(interpolateLab, [...r.cold, r.mid]);
  const hotI = piecewise(interpolateLab, [r.mid, ...r.hot]);
  let { lo, hi } = currentScale();
  const m = metric();
  let center = 0;
  if (isAge(m)) {
    // shares diverge from the national share; limits rounded out to whole percent
    center = META.age.avg[m];
    lo = Math.min(Math.floor(lo * 100) / 100, center - 0.01);
    hi = Math.max(Math.ceil(hi * 100) / 100, center + 0.01);
  } else {
    if (lo >= 0) lo = -Math.max(hi * 0.1, 1e-4);
    if (hi <= 0) hi = Math.max(-lo * 0.1, 1e-4);
    lo = -niceCeil(-lo);
    hi = niceCeil(hi);
  }
  const fn = (v) => {
    if (v == null || Number.isNaN(v)) return null;
    const d = v - center;
    if (d < 0) return coldI(1 - Math.min(d / (lo - center), 1));
    return hotI(Math.min(d / (hi - center), 1));
  };
  fn.lo = lo;
  fn.hi = hi;
  fn.center = center;
  fn.coldI = coldI;
  fn.hotI = hotI;
  return fn;
}

const recOf = (code) => {
  if (state.kind === 'a') return ageRec(state.county ? dataOf(code)?.a : TOWNS[code]?.a);
  if (tl.on) {
    const se = seriesOf(code);
    if (!se) return null;
    const [m, q] = curFrame();
    return tlRec(se, m, tlBase(se, q));
  }
  if (!state.county) return TOWNS[code]?.v[state.period] ?? null;
  return dataOf(code)?.v[state.period] ?? null;
};
const nameOf = (code, f) => {
  if (!state.county) return TOWNS[code]?.n ?? f?.properties.name ?? code;
  const d = dataOf(code);
  return d ? `${d.n}` : (f?.properties.name ?? code);
};
const townNameOf = (tcode) => TOWNS[tcode]?.n ?? '';

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

// ---------- playback data ----------
// Encoded series (see scripts/build_timeline.py): i = first month index, p = [P[i], ΔP...],
// s = monthly net migration from month i+1, a = sparse boundary transfers [[k, n]].
function decodeSeries(e) {
  const N = TLMETA.months.length;
  const P = new Array(N).fill(null), S = new Array(N).fill(0), A = new Array(N).fill(0);
  let x = 0;
  e.p.forEach((d, k) => { x = k ? x + d : d; P[e.i + k] = x; });
  const s = new Array(N).fill(0), a = new Array(N).fill(0);
  e.s.forEach((v, k) => { s[e.i + 1 + k] = v; });
  for (const [k, v] of e.a) a[k] = v;
  for (let k = 1; k < N; k++) { S[k] = S[k - 1] + s[k]; A[k] = A[k - 1] + a[k]; }
  return { i: e.i, P, S, A };
}

async function ensureTimeline() {
  if (!TLMETA) TLMETA = await getJSON('data/timeline/meta.json');
  // national towns are also needed for the comparison table
  const keys = !state.county ? ['towns'] : [...involvedCounties(), ...(comparing() ? ['towns'] : [])];
  await Promise.all(keys.filter((k) => !tlCache[k]).map(async (key) => {
    const raw = await getJSON(`data/timeline/${key}.json`);
    const out = {};
    for (const [c, e] of Object.entries(raw)) if (e) out[c] = decodeSeries(e);
    tlCache[key] = out;
  }));
}

const seriesOf = (code) => (state.county ? tlCache[ccOf(code)] : tlCache.towns)?.[code];

// frames as [month index, previous frame's month index]; must match build_timeline.py
const framesCache = {};
function tlFrames(step = tl.step) {
  if (framesCache[step]) return framesCache[step];
  const ms = TLMETA.months, n = ms.length;
  let f;
  if (step === 'month') f = ms.slice(1).map((_, j) => [j + 1, j]);
  else {
    const ends = [];
    for (let k = 1; k < n; k++) if (ms[k].endsWith('12') || k === n - 1) ends.push(k);
    f = ends.map((k, j) => [k, j ? ends[j - 1] : 0]);
  }
  return (framesCache[step] = f);
}
const curFrame = () => tlFrames()[Math.min(tl.frame, tlFrames().length - 1)];
const tlBase = (se, q) => (tl.mode === 'cum' ? se.i : q);

// a record shaped like the period records: [ps, pe, nat, soc, adj, g, s]
function tlRec(se, m, b) {
  if (b == null || m < b) return null;
  const pb = se.P[b], pm = se.P[m];
  if (pb == null || pm == null || pb <= 0) return null;
  const adj = se.A[m] - se.A[b], soc = se.S[m] - se.S[b];
  return [pb, pm, pm - pb - soc - adj, soc, adj, (pm - pb - adj) / pb, soc / pb];
}

// fixed scale for the whole animation: national ones are precomputed, county / town ones here
function tlScale() {
  const m = metric();
  if (!state.county) return TLMETA.scales.town[tl.mode][tl.step][m];
  if (base() === 'national') return TLMETA.scales.village[tl.mode][tl.step][m];
  const key = [state.county, base(), base() === 'county' ? '' : [...shownTowns()].sort().join(','), tl.mode, tl.step, m].join('|');
  if (scaleCache[key]) return scaleCache[key];
  const sers = base() === 'county'
    ? Object.values(tlCache[state.county])
    : shownVillages().map(([c]) => seriesOf(c)).filter(Boolean);
  const frames = tl.mode === 'cum' ? [tlFrames().at(-1)] : tlFrames();
  const vals = [];
  for (const [fm, q] of frames) for (const se of sers) {
    const r = tlRec(se, fm, tlBase(se, q));
    if (r && r[0] >= 200) vals.push(val(r, m));
  }
  vals.sort((a, b) => a - b);
  return (scaleCache[key] = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) });
}

function frameLabel([m, q]) {
  const ms = TLMETA.months, y = +ms[m].slice(0, -2), mo = +ms[m].slice(-2);
  const since = `自${rocLabel(ms[0])}起累計`;
  if (tl.step === 'month') return [`${y}年${mo}月`, tl.mode === 'cum' ? since : '當月增減'];
  if (tl.mode === 'cum') return [mo === 12 ? `${y}年底` : `${y}年${mo}月`, since];
  const qy = +ms[q].slice(0, -2), from = qy === y ? +ms[q].slice(-2) + 1 : 1;
  return [from === 1 && mo === 12 ? `${y}年` : `${y}年${from}–${mo}月`, '當年增減'];
}

// ---------- render ----------
// county / town maps keep clear of the +/- buttons around the edge (and the tools on the right)
const RING = 40, TOOLS = 64;
const ringExtent = (w, h) => [[RING, RING], [w - TOOLS - RING / 2, h - RING]];
function size() {
  const r = $('map-wrap').getBoundingClientRect();
  return [Math.max(r.width, 100), Math.max(r.height, 100)];
}

function draw() {
  const [w, h] = size();
  svg.attr('viewBox', `0 0 ${w} ${h}`);
  gAreas.selectAll('*').remove();
  gOutline.selectAll('*').remove();
  gInsetFrames.selectAll('*').remove();
  gHl.selectAll('*').remove();
  gLabels.selectAll('*').remove();

  const color = colorFn();
  let groups; // [{features, path}]
  let outlines = []; // [{geom, path}]
  let labels = []; // [{text, xy}]

  cmpView = null;
  if (!state.county) {
    const topo = cache.nation.topo;
    const towns = feature(topo, topo.objects.pdmaptw).features;
    const main = towns.filter((f) => !inInset(f.properties.code));
    const pad = 12;
    const pMain = geoMercator().fitExtent([[pad, pad], [w - pad, h - pad]], MAIN_EXTENT);
    groups = [{ features: main, path: geoPath(pMain) }];
    const countyMesh = mesh(topo, topo.objects.county, (a, b) => a !== b);
    outlines.push({ geom: countyMesh, path: geoPath(pMain) });

    // insets for 連江縣 / 金門縣, stacked in the top-left corner
    const bw = Math.min(w * 0.26, 140);
    const bh = Math.min(h * 0.16, 110);
    Object.keys(INSETS).forEach((cc, i) => {
      const fs = towns.filter((f) => f.properties.code.startsWith(cc) && inInset(f.properties.code));
      const box = [[pad, pad + i * (bh + 8)], [pad + bw, pad + i * (bh + 8) + bh]];
      const p = geoMercator().fitExtent([[box[0][0] + 6, box[0][1] + 6], [box[1][0] - 6, box[1][1] - 16]], { type: 'FeatureCollection', features: fs });
      groups.push({ features: fs, path: geoPath(p) });
      gInsetFrames.append('rect').attr('class', 'inset-frame').attr('x', box[0][0]).attr('y', box[0][1]).attr('width', bw).attr('height', bh).attr('rx', 6);
      gInsetFrames.append('text').attr('class', 'label').attr('x', box[0][0] + bw / 2).attr('y', box[1][1] - 4).style('font-size', '11px').text(INSETS[cc]);
    });

    // county labels at the centroid of their largest town group (main island only)
    const counties = feature(topo, topo.objects.county).features.filter((f) => !INSETS[f.properties.code]);
    const pth = geoPath(pMain);
    labels = counties.map((f) => ({ text: f.properties.name.replace(/[市縣]$/, ''), xy: pth.centroid(mainPart(f)), area: pth.area(f), minK: 0 }));
  } else if (comparing()) {
    // several towns / partial counties side by side: every involved county's villages on one projection
    const towns = shownTowns();
    const shownT = (g) => g && towns.has(g.properties.code);
    const vills = [];
    const topos = involvedCounties().map((cc) => cache[cc].geo.topo);
    for (const topo of topos) for (const f of feature(topo, topo.objects.pdmaptw).features) if (towns.has(townOf(f.properties.code))) vills.push(f);
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(vills));
    const path = geoPath(proj);
    groups = [{ features: vills, path }];
    for (const topo of topos) {
      const tg = topo.objects.town;
      outlines.push({ geom: mesh(topo, tg, (a, b) => shownT(a) || shownT(b)), path });
      // whole units: the primary county / town solid, added groups dashed (county level: partial counties)
      const own = tg.geometries.filter((g) => shownT(g) && (state.town ? g.properties.code === state.town : ccOf(g.properties.code) === state.county));
      const added = tg.geometries.filter((g) => shownT(g) && !own.includes(g));
      if (own.length) outlines.push({ geom: merge(topo, own), path, cls: 'unit' });
      if (added.length && !state.town) outlines.push({ geom: merge(topo, added), path, cls: 'unit partial' });
      if (added.length && state.town) outlines.push({ geom: merge(topo, added), path, cls: 'unit' });
      if (!state.town) {
        for (const f of feature(topo, tg).features.filter((f) => towns.has(f.properties.code))) {
          labels.push({ text: f.properties.name.slice(3), xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 });
        }
      }
    }
    if (state.town) {
      labels = vills
        .filter((f) => dataOf(f.properties.code))
        .map((f) => ({ text: dataOf(f.properties.code).n, xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
    }
    cmpView = { proj };
  } else if (state.town) {
    const { topo } = cache[state.county].geo;
    const vills = feature(topo, topo.objects.pdmaptw).features.filter((f) => townOf(f.properties.code) === state.town);
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(vills));
    const path = geoPath(proj);
    cmpView = { proj };
    groups = [{ features: vills, path }];
    const townF = feature(topo, topo.objects.town).features.filter((f) => f.properties.code === state.town);
    outlines.push({ geom: { type: 'FeatureCollection', features: townF }, path });
    const data = cache[state.county].data;
    labels = vills
      .filter((f) => data[f.properties.code])
      .map((f) => ({ text: data[f.properties.code].n, xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
  } else {
    const { topo } = cache[state.county].geo;
    const vills = feature(topo, topo.objects.pdmaptw).features;
    const towns = feature(topo, topo.objects.town).features;
    const inset = COUNTY_INSETS[state.county];
    const inInsetTown = (code) => inset && code.startsWith(inset.town);
    const mainV = vills.filter((f) => !inInsetTown(f.properties.code));
    const pad = 16;
    const proj = geoMercator().fitExtent(ringExtent(w, h), fitShape(mainV));
    const path = geoPath(proj);
    cmpView = { proj };
    groups = [{ features: mainV, path }];
    const mainTowns = towns.filter((f) => !inInsetTown(f.properties.code));
    outlines.push({ geom: mesh(topo, topo.objects.town, (a, b) => a !== b || !inInsetTown(a.properties.code)), path });
    labels = mainTowns.map((f) => ({ text: f.properties.name.replace(/^.{3}/, ''), xy: path.centroid(mainPart(f)), area: path.area(f), minK: 0 }));
    if (inset) {
      const fs = vills.filter((f) => inInsetTown(f.properties.code));
      const bw = Math.min(w * 0.3, 140), bh = Math.min(h * 0.16, 100);
      const box = [[pad, pad], [pad + bw, pad + bh]];
      const p = geoMercator().fitExtent([[box[0][0] + 8, box[0][1] + 8], [box[1][0] - 8, box[1][1] - 18]], { type: 'FeatureCollection', features: fs });
      groups.push({ features: fs, path: geoPath(p) });
      gInsetFrames.append('rect').attr('class', 'inset-frame').attr('x', box[0][0]).attr('y', box[0][1]).attr('width', bw).attr('height', bh).attr('rx', 6);
      gInsetFrames.append('text').attr('class', 'label').attr('x', box[0][0] + bw / 2).attr('y', box[1][1] - 5).style('font-size', '11px').text(inset.label);
    }
  }

  currentFeatures = [];
  for (const g of groups) {
    for (const f of g.features) {
      const code = f.properties.code;
      const rec = recOf(code);
      const v = val(rec, metric());
      const c = color(v);
      // codes with letters (…S01 islets, …P01 ports, …R01 rivers) are land outside any village
      if (!/^\d+$/.test(code)) {
        gAreas.append('path').attr('d', g.path(f)).attr('class', 'area off');
        continue;
      }
      gAreas
        .append('path')
        .attr('d', g.path(f))
        .attr('class', `area${c ? '' : ' nodata'}`)
        .attr('fill', c ?? 'url(#nodata)')
        .datum({ code, f, path: g.path })
        .on('click', (ev, d) => {
          ev.stopPropagation();
          // national map: a tap goes straight into that county's village map
          // a tap drills down: national -> county -> town; on a town map it opens the village card
          const cc = d.code.slice(0, 5);
          if (!state.county && META.villageCounties.includes(cc)) location.hash = hashOf(cc);
          else if (state.county && !state.town) location.hash = hashOf(townOf(d.code));
          else selectArea(d.code);
        })
        .on('pointermove', (ev, d) => {
          if (ev.pointerType !== 'mouse') return;
          showTip(ev, d.code, d.f);
        })
        .on('pointerleave', () => (tooltip.hidden = true));
      currentFeatures.push({ code, f, path: g.path });
    }
  }
  svg.attr('data-level', state.town ? 'town' : state.county ? 'county' : 'nation');
  for (const o of outlines) gOutline.append('path').attr('class', `outline-halo ${o.cls ?? ''}`).attr('d', o.path(o.geom));
  for (const o of outlines) gOutline.append('path').attr('class', `outline ${o.cls ?? ''}`).attr('d', o.path(o.geom));

  gLabels
    .selectAll('text')
    .data(labels.filter((l) => Number.isFinite(l.xy[0])))
    .join('text')
    .attr('class', 'label')
    .text((d) => d.text);
  placeLabels();
  drawHighlight();
  drawLegend(color);
  buildCompareButtons();
}

// place labels at the zoomed position; where two collide, keep the larger area's label
function placeLabels() {
  const placed = [];
  const nodes = gLabels.selectAll('text').nodes().map((n) => ({ n, d: select(n).datum() }));
  nodes.sort((a, b) => (b.d.area ?? 0) - (a.d.area ?? 0));
  for (const { n, d } of nodes) {
    const x = transform.applyX(d.xy[0]);
    const y = transform.applyY(d.xy[1]) + 4;
    const hw = d.text.length * 6.5 + 2, hh = 8;
    const box = [x - hw, y - hh - 4, x + hw, y + hh - 4];
    const hit = placed.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    const show = state.labels && transform.k >= d.minK && !hit;
    if (show) placed.push(box);
    select(n).attr('x', x).attr('y', y).attr('display', show ? null : 'none');
  }
}

function drawHighlight() {
  gHl.selectAll('*').remove();
  if (!state.selected) return;
  const it = currentFeatures.find((x) => x.code === state.selected);
  if (it) gHl.append('path').attr('class', 'hl').attr('d', it.path(it.f));
}

function drawLegend(color) {
  const stops = [];
  for (let i = 0; i <= 10; i++) stops.push(`${color.coldI(i / 10)} ${i * 5}%`);
  for (let i = 0; i <= 10; i++) stops.push(`${color.hotI(i / 10)} ${50 + i * 5}%`);
  const unit = state.county ? '里' : '鄉鎮市區';
  const baseTxt = !state.county ? '全國鄉鎮市區' : base() === 'national' ? '全國各里' : base() === 'compare' ? '比較範圍各里' : base() === 'town' ? `${townNameOf(state.town).slice(3)}各里` : `${META.counties[state.county].name}各里`;
  $('legend').innerHTML = `
    <div class="scale">
      <div class="ends">${esc(METRIC[metric()])}・${isAge(metric()) ? esc(META.age.label) : tl.on ? (tl.mode === 'cum' ? '累計' : tl.step === 'year' ? '每年' : '每月') : esc(period().label)}・${esc(baseTxt)}基準</div>
      <div class="ramp" style="background:linear-gradient(90deg, ${stops.join(',')})"></div>
      ${isAge(metric())
        ? `<div class="ticks"><span>較低 ≤${fmtLimit(color.lo)}</span><span>全國 ${fmtShare(color.center)}</span><span>≥${fmtLimit(color.hi)} 較高</span></div>`
        : `<div class="ticks"><span>減少 ≤${fmtLimit(color.lo)}</span><span>0</span><span>≥${fmtLimit(color.hi)} 增加</span></div>`}
    </div>
    <div class="nd"><i></i>無資料</div>`;
  $('legend').title = `色階上下限為${baseTxt}（人口 ≥ 200 的${unit}）的第 5 與第 95 百分位數`;
}

function showTip(ev, code, f) {
  const rec = recOf(code);
  const wrap = $('map-wrap').getBoundingClientRect();
  tooltip.innerHTML = `<b>${esc(fullName(code, f))}</b>${METRIC[metric()]} ${fmtVal(val(rec, metric()))}`;
  tooltip.hidden = false;
  const x = ev.clientX - wrap.left;
  const y = ev.clientY - wrap.top;
  tooltip.style.left = `${Math.min(x + 14, wrap.width - tooltip.offsetWidth - 8)}px`;
  tooltip.style.top = `${Math.max(y - tooltip.offsetHeight - 10, 8)}px`;
}

function fullName(code, f) {
  if (!state.county) return nameOf(code, f);
  const d = dataOf(code);
  if (!d) return f?.properties.name ?? code;
  const tn = townNameOf(townOf(code));
  return `${ccOf(code) === state.county ? tn.slice(3) : tn} ${d.n}`; // other counties keep the county name
}

// ---------- comparison with neighbours ----------
const DIRS = ['東', '東北', '北', '西北', '西', '西南', '南', '東南'];
let NB = null;
// town adjacency (shared borders) and centroids from the national town map
function nbInfo() {
  if (NB) return NB;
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
  return (NB = { adj, cent, ccent });
}
// 8-way compass direction of a point seen from the primary area's centre
function dirOf([lon, lat]) {
  const nb = nbInfo();
  const [lon0, lat0] = state.town ? nb.cent[state.town] : nb.ccent[state.county];
  const a = Math.atan2(lat - lat0, (lon - lon0) * Math.cos((lat0 * Math.PI) / 180));
  return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
}
const shortTown = (t) => (ccOf(t) === state.county ? TOWNS[t].n.slice(3) : TOWNS[t].n);
const dirOfTown = (t) => dirOf(nbInfo().cent[t]);
// the k-th layer (1-based) added in a direction
function layerInfo() {
  const count = {};
  return state.layers.map((towns, i) => {
    const d = dirOfTown(towns[0]);
    count[d] = (count[d] ?? 0) + 1;
    return { i, d, k: count[d], towns, label: `${DIRS[d]}方第${count[d]}層`, names: towns.map(shortTown).join('、') };
  });
}
const villagesIn = (towns) => towns.reduce((n, t) => n + (TOWNS[t]?.k ?? 0), 0);

function buildCompareButtons() {
  const layer = $('cmp-layer');
  layer.innerHTML = '';
  if (cmpView) cmpView.buttons = [];
  if (!state.county || !cmpView || (tl.on && tl.playing)) return;
  const nb = nbInfo();
  const shown = shownTowns();
  const addable = new Map(); // direction -> towns bordering the shown area on that side
  for (const t of shown) for (const n of nb.adj[t] ?? []) {
    if (shown.has(n) || !TOWNS[n] || !META.villageCounties.includes(ccOf(n))) continue;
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
      go: () => { pendingToast = `已加入：${desc}`; return [...state.layers, towns]; },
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
      go: () => { pendingToast = `已移除：${what}（${names}）`; return state.layers.filter((_, i) => !gone.some((x) => x.i === i)); },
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
  cmpView.buttons = buttons;
  placeCompareButtons();
}
const centreOf = (towns) => {
  const cs = towns.map((t) => nbInfo().cent[t]);
  return [cs.reduce((s, c) => s + c[0], 0) / cs.length, cs.reduce((s, c) => s + c[1], 0) / cs.length];
};

// fixed compass slots around the map edge (independent of zoom): each direction has its + and,
// next to it along the edge, the layers added on that side in order (−1, −2, …)
function placeCompareButtons() {
  if (!cmpView?.buttons?.length) return;
  const [w, h] = size();
  const S = 34, GAP = 6, M = 6 + S / 2; // button size, spacing, margin to the edge
  const L = M, R = w - TOOLS - S / 2, T = M, B = h - M, CX = (L + R) / 2, CY = (T + B) / 2;
  // [x, y, step dx, step dy] per direction index (0 東, 1 東北, 2 北, 3 西北, 4 西, 5 西南, 6 南, 7 東南)
  const slot = [[R, CY, 0, 1], [R, T, -1, 0], [CX, T, 1, 0], [L, T, 1, 0], [L, CY, 0, 1], [L, B, 1, 0], [CX, B, 1, 0], [R, B, -1, 0]];
  const bySlot = {};
  for (const b of cmpView.buttons) (bySlot[b.dir] ??= []).push(b);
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

// Shareable URL: #<place>+<layer>+<layer>?k=p&u=n&p=5y&b=national[&tl=cum.year.3]
// place = county (#68000) or town (#68000020) code, empty for the national map; a layer lists
// the towns added for comparison, joined by '.'.
function settingsQuery() {
  const q = new URLSearchParams({ k: state.kind, u: state.unit, p: period().id, b: state.base });
  if (tl.on) q.set('tl', `${tl.mode}.${tl.step}.${tl.frame}`);
  return q.toString();
}
const hashOf = (primary = null, layers = []) => `#${[primary ?? '', ...layers.map((l) => l.join('.'))].join('+')}?${settingsQuery()}`;
let pendingTl = null; // playback state requested by the URL, applied once the data is loaded

// summed records for the comparison table: whole primary county, added groups, or towns
function aggRec(towns, isCounty) {
  if (tl.on) {
    const sers = (isCounty ? Object.keys(TOWNS).filter((t) => t.startsWith(isCounty)) : towns).map((t) => tlCache.towns?.[t]).filter(Boolean);
    if (!sers.length) return null;
    const N = TLMETA.months.length;
    const sum = { i: 0, P: new Array(N).fill(0), S: new Array(N).fill(0), A: new Array(N).fill(0) };
    for (const se of sers) for (let k = 0; k < N; k++) { sum.P[k] += se.P[k] ?? 0; sum.S[k] += se.S[k]; sum.A[k] += se.A[k]; }
    const [m, q] = curFrame();
    return tlRec(sum, m, tlBase(sum, q));
  }
  if (isCounty) return META.counties[isCounty].v[state.period];
  const recs = towns.map((t) => TOWNS[t]?.v[state.period]).filter(Boolean);
  if (!recs.length) return null;
  const r = [0, 0, 0, 0, 0].map((_, j) => recs.reduce((s, x) => s + x[j], 0));
  return [...r, (r[1] - r[0] - r[4]) / r[0], r[3] / r[0]];
}

function openCompare(keepScroll = false) {
  const units = [];
  if (state.town) for (const t of [state.town, ...state.extra]) units.push({ name: shortTown(t), towns: [t], rec: aggRec([t]) });
  else {
    units.push({ name: META.counties[state.county].name, county: state.county, rec: aggRec(null, state.county) });
    for (const L of layerInfo()) units.push({ name: L.label, detail: L.names, towns: L.towns, rec: aggRec(L.towns) });
  }
  const m = metric();
  if (isAge(m)) {
    // age structure: sum [population, 65+, 0–14] of the towns (or the county)
    const sumAge = (as) => (as.length ? [0, 1, 2].map((j) => as.reduce((t, a) => t + a[j], 0)) : null);
    const ageOf = (u) => ageRec(u.county ? META.counties[u.county].a : sumAge(u.towns.map((t) => TOWNS[t]?.a).filter(Boolean)));
    for (const u of units) u.rec = ageOf(u);
  }
  units.sort((a, b) => (val(b.rec, m) ?? -Infinity) - (val(a.rec, m) ?? -Infinity));
  const cols = isAge(m)
    ? [['總人口', (r) => fmtInt(r[0])], ['65歲以上', (r) => fmtInt(r[9])], ['65歲以上比例', (r) => fmtShare(r[7]), 'o'], ['0–14歲比例', (r) => fmtShare(r[8]), 'y']]
    : [['期初人口', (r) => fmtInt(r[0])], ['期末人口', (r) => fmtInt(r[1])], ['人口增加數', (r) => fmtVal(val(r, 'n'), 'n'), 'n'], ['人口增長率', (r) => fmtVal(val(r, 'g'), 'g'), 'g'], ['社會增加數', (r) => fmtVal(val(r, 'c'), 'c'), 'c'], ['社會增加率', (r) => fmtVal(val(r, 's'), 's'), 's'], ['自然增加數', (r) => fmtVal(val(r, 'z'), 'z'), 'z'], ['自然增加率', (r) => fmtVal(val(r, 'x'), 'x'), 'x']];
  const when = isAge(m) ? `資料時間 ${META.age.label}` : tl.on ? frameLabel(curFrame()).join(' ') : `${period().label}（${rocLabel(period().start)} → ${rocLabel(period().end)}）`;
  openSheet(`<h2>比較表</h2><div class="sub">${esc(when)}・依${METRIC[m]}排序</div>
    <div class="cmp-table"><table><thead><tr><th>區域</th>${cols.map(([h, , k]) => `<th${k === m ? ' class="on"' : ''}>${h}</th>`).join('')}</tr></thead>
    <tbody>${units.map((u) => `<tr><th>${esc(u.name)}${u.detail ? `<small>${esc(u.detail)}</small>` : ''}</th>${cols.map(([, f, k]) => `<td${k === m ? ' class="on"' : ''}>${u.rec ? f(u.rec) : '—'}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="note">${state.town ? '各鄉鎮市區的合計。' : '縣市為全縣合計；加入的鄰近區域每一層為該層各區合計。'}數字由各鄉鎮市區資料加總，與地圖色階無關。</p>`, keepScroll);
}

// ---------- sheet ----------
function openSheet(html, keepScroll = false) {
  const top = $('sheet').scrollTop;
  $('sheet-body').innerHTML = html;
  $('sheet').hidden = false;
  $('sheet').scrollTop = keepScroll ? top : 0;
}
function closeSheet() {
  $('sheet').hidden = true;
  if (state.selected) {
    state.selected = null;
    drawHighlight();
  }
}

function rankOf(code, pool) {
  const m = metric();
  const arr = pool.filter((x) => x.rec).sort((a, b) => val(b.rec, m) - val(a.rec, m));
  const i = arr.findIndex((x) => x.code === code);
  return i < 0 ? null : [i + 1, arr.length];
}

function unitPool() {
  if (!state.county) return Object.entries(TOWNS).map(([code, d]) => ({ code, name: d.n, rec: recOf(code) }));
  return shownVillages().map(([code, d]) => ({
    code,
    name: state.town && !comparing() ? d.n : fullName(code),
    rec: recOf(code),
    town: townOf(code),
  }));
}

// monthly population line for the info card, with the period (or the playback frame) shaded
function trendHtml(code) {
  const se = seriesOf(code);
  if (!TLMETA || !se) {
    ensureTimeline()
      .then(() => { if (state.selected === code && !$('sheet').hidden && seriesOf(code)) selectArea(code, true); })
      .catch(() => {});
    return `<div class="trend"><div class="t-head">人口走勢載入中…</div></div>`;
  }
  const ms = TLMETA.months, N = ms.length, i = se.i;
  let lo = Infinity, hi = -Infinity;
  for (let k = i; k < N; k++) if (se.P[k] != null) { lo = Math.min(lo, se.P[k]); hi = Math.max(hi, se.P[k]); }
  const pad = (hi - lo) * 0.1 || Math.max(1, hi * 0.01);
  lo -= pad; hi += pad;
  const W = 300, H = 72, x = (k) => ((k / (N - 1)) * W).toFixed(1), y = (v) => (H - ((v - lo) / (hi - lo)) * H).toFixed(1);
  let d = '';
  for (let k = i; k < N; k++) if (se.P[k] != null) d += `${d ? 'L' : 'M'}${x(k)},${y(se.P[k])}`;
  let b, m;
  if (tl.on) { const f = curFrame(); m = f[0]; b = tlBase(se, f[1]); }
  else { b = ms.indexOf(period().start); m = N - 1; }
  b = Math.max(b, i);
  const band = m > b ? `<rect class="t-band" x="${x(b)}" y="0" width="${(x(m) - x(b)).toFixed(1)}" height="${H}"/>` : '';
  const mark = tl.on ? `<line class="t-mark" x1="${x(m)}" x2="${x(m)}" y1="0" y2="${H}"/>` : '';
  return `<div class="trend"><div class="t-head">戶籍人口走勢（每月）・陰影為${tl.on ? '目前畫面' : '所選期間'}</div>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${band}<path class="t-area" d="${d}L${x(N - 1)},${H}L${x(i)},${H}Z"/><path class="t-line" d="${d}"/>${mark}</svg>
    <div class="t-foot"><span>${rocLabel(ms[i])} ${fmtInt(se.P[i])} 人</span><span>${rocLabel(ms[N - 1])} ${fmtInt(se.P[N - 1])} 人</span></div></div>`;
}

function selectArea(code, keepScroll = false) {
  tooltip.hidden = true;
  state.selected = code;
  drawHighlight();
  const it = currentFeatures.find((x) => x.code === code);
  const rec = recOf(code);
  const p = period();
  const color = colorFn();
  const name = fullName(code, it?.f);
  let sub = `${rocLabel(p.start)} → ${rocLabel(p.end)}（${esc(p.label)}）`;
  if (tl.on) {
    const se = seriesOf(code), [m, q] = curFrame(), b = se ? tlBase(se, q) : q;
    sub = `${rocLabel(TLMETA.months[Math.max(b, 0)])} → ${rocLabel(TLMETA.months[m])}（${tl.mode === 'cum' ? '累計' : '當期'}）`;
  }
  if (isAge(metric())) sub = `資料時間：${esc(META.age.label)}（戶籍人口）`;
  let html = `<h2>${esc(name)}</h2><div class="sub">${sub}</div>${trendHtml(code)}`;

  if (isAge(metric())) {
    if (!rec) html += `<p class="note">無資料。</p>`;
    else {
      const cur = metric();
      const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${METRIC[m]}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m)) : 'transparent'}"></i>${fmtShare(val(rec, m))}</div></div>`;
      const rows = [
        ['總人口', fmtInt(rec[0])],
        ['65歲以上人口', fmtInt(rec[9])],
        ['0–14歲人口', fmtInt(rec[10])],
        [`全國 65歲以上／0–14歲`, `${fmtShare(META.age.avg.o)}／${fmtShare(META.age.avg.y)}`],
      ];
      const r = rankOf(code, state.county ? Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c) })) : unitPool());
      if (r) rows.push([`${METRIC[cur]} ${state.county ? '縣市內' : '全國'}排名（高→低）`, `${r[0]} / ${r[1]}`]);
      html += `<div class="kpis">${kpi('o')}${kpi('y')}</div><table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
      if (rec[0] < 200) html += `<p class="note">人口少於 200 人，比例容易受少數人影響，解讀時請留意。</p>`;
    }
  } else if (!rec) {
    html += `<p class="note">${tl.on ? '此時這個里還沒設立，沒有資料。' : state.county ? '此里在期間起點尚未設立（新設里），無法計算這段期間的增長。可改選較短的期間。' : '無資料。'}</p>`;
  } else {
    const cur = metric();
    const kpi = (m) => `<div class="kpi${cur === m ? ' on' : ''}"><div class="k">${METRIC[m]}</div><div class="v"><i style="background:${cur === m ? color(val(rec, m)) : 'transparent'}"></i>${fmtVal(val(rec, m), m)}</div></div>`;
    html += `<div class="kpis">${kpi('n')}${kpi('g')}${kpi('c')}${kpi('s')}${kpi('z')}${kpi('x')}</div>`;
    const rows = [
      ['期初人口', fmtInt(rec[F.ps])],
      ['期末人口', fmtInt(rec[F.pe])],
      ['人口增減', fmtDelta(rec[F.pe] - rec[F.ps])],
      ['　自然增加（出生−死亡）', fmtDelta(rec[F.nat])],
      ['　社會增加（遷入−遷出）', fmtDelta(rec[F.soc])],
    ];
    if (rec[F.adj]) rows.push(['　村里界線調整', fmtDelta(rec[F.adj])]);
    const pool = unitPool();
    if (state.county) {
      const t = townOf(code);
      const all = Object.keys(cache[ccOf(code)].data).map((c) => ({ code: c, rec: recOf(c), town: townOf(c) }));
      const r1 = rankOf(code, all);
      const r2 = rankOf(code, all.filter((x) => x.town === t));
      if (r1) rows.push([`${METRIC[metric()]} 縣市內排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${METRIC[metric()]} 區內排名`, `${r2[0]} / ${r2[1]}`]);
    } else {
      const r1 = rankOf(code, pool);
      const r2 = rankOf(code, pool.filter((x) => x.code.slice(0, 5) === code.slice(0, 5)));
      if (r1) rows.push([`${METRIC[metric()]} 全國排名`, `${r1[0]} / ${r1[1]}`]);
      if (r2) rows.push([`${METRIC[metric()]} 縣市內排名`, `${r2[0]} / ${r2[1]}`]);
    }
    html += `<table class="facts">${rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('')}</table>`;
    if (rec[F.adj]) html += `<p class="note">期間內有村里界線調整，「人口增長率」已扣除調整造成的人口移轉，只計自然增加與社會增加。</p>`;
    if (rec[F.ps] < 200) html += `<p class="note">人口少於 200 人，比率容易劇烈波動，解讀時請留意。</p>`;
  }

  if (state.county && !state.town) {
    html += `<button class="btn" data-go="${townOf(code)}">查看${esc(townNameOf(townOf(code)).slice(3))}各里 →</button>`;
  }
  if (!state.county) {
    const cc = code.slice(0, 5);
    const cname = META.counties[cc]?.name ?? '';
    if (META.villageCounties.includes(cc)) {
      html += `<button class="btn" data-go="${cc}">查看${esc(cname)}各里 →</button>`;
    } else {
      html += `<p class="note">${esc(cname)}的村里圖尚未開放。</p>`;
    }
  }
  openSheet(html, keepScroll);
}

function openList(keepScroll = false) {
  const m = metric();
  const items = unitPool()
    .filter((x) => x.rec)
    .sort((a, b) => (state.sort === 'desc' ? val(b.rec, m) - val(a.rec, m) : val(a.rec, m) - val(b.rec, m)));
  const color = colorFn();
  const title = comparing() ? '比較範圍各里' : state.town ? `${townNameOf(state.town)}各里` : state.county ? `${META.counties[state.county].name}各里` : '全國鄉鎮市區';
  const html = `<h2>${esc(title)}排行</h2>
    <div class="sub">${METRIC[metric()]}・${esc(isAge(metric()) ? META.age.label : tl.on ? frameLabel(curFrame()).join(' ') : period().label)}・共 ${items.length} 筆</div>
    <div class="list-tabs"><div class="seg" id="seg-sort">
      <button data-v="desc" aria-checked="${state.sort === 'desc'}">由高到低</button>
      <button data-v="asc" aria-checked="${state.sort === 'asc'}">由低到高</button></div></div>
    <ol class="rank">${items
      .map((x, i) => `<li data-code="${x.code}"><span class="no">${i + 1}</span><span class="sw" style="background:${color(val(x.rec, m))}"></span><span class="nm">${esc(x.name)}</span><span class="val">${fmtVal(val(x.rec, m), m)}</span></li>`)
      .join('')}</ol>`;
  openSheet(html, keepScroll);
}

function openAbout() {
  const p = period();
  openSheet(`<div class="about"><h2>關於這張圖</h2>
    <p>顏色代表人口變化：越藍代表人口減少越多（冷），越紅代表增加越多（熱），灰色接近 0。</p>
    <h3>指標</h3>
    <p><b>人口增加數</b>＝期末人口 − 期初人口 − 村里界線調整。扣除界線調整，是為了不讓里的合併或分割看起來像人口暴增或暴跌。<b>人口增長率</b>＝人口增加數 ÷ 期初人口。</p>
    <p><b>社會增加數</b>＝期間內遷入 − 遷出的人數，只看人口移動，不含出生與死亡。遷入遷出包含跨縣市、跨區，以及同區內不同里之間的遷移。<b>社會增加率</b>＝社會增加數 ÷ 期初人口。</p>
    <p><b>自然增加數</b>＝出生 − 死亡，由「人口增減 − 社會增加 − 村里界線調整」推算（含少量其他戶籍登記）。<b>自然增加率</b>＝自然增加數 ÷ 期初人口。和社會增加並排看，可以分辨一個地方是「生得少、老化」還是「人搬走」。</p>
    <p>「人數」容易受區域大小影響，人口多的地方數字自然大；「比率」則能比較大小不同的區域。</p>
    <p><b>年齡結構</b>顯示最新月份 65 歲以上與 0–14 歲人口占總人口的比例。顏色以全國比例為中心：紅色代表高於全國，藍色代表低於全國。</p>
    <h3>色階基準</h3>
    <p>色階的上下限取該基準中各區域（人口 200 人以上）的第 5 與第 95 百分位數，再往外取整數（例如 352 人取成 400 人、12.5% 取成 15%），超過的區域顯示為最深色。「全國基準」（預設）用全國所有的里，各縣市、各鄉鎮市區的色階上下限都相同，顏色可以直接互相比較；「縣市基準」只用該縣市的里，比較容易看出縣市內部的差異；在鄉鎮市區頁面還可以選「鄉鎮基準」，只用該鄉鎮市區的里。</p>
    <h3>播放歷年變化</h3>
    <p>按「▶ 播放歷年變化」可以逐年或逐月播放。「累計」顯示從 107 年 1 月（新設的里從設立那個月）到該時間點累計增加多少；「當期」只顯示那一年或那個月的增減。整段播放使用同一組色階上下限，顏色可以前後比較。點選區域會顯示每月人口走勢圖。</p>
    <h3>與鄰近地區比較</h3>
    <p>在縣市或鄉鎮市區頁面，地圖四周八個方位各有一個「＋」，每按一次就把那個方向接壤的地區再加一層進來（可跨縣市）。加入的每一層會在「＋」旁依順序顯示為「－1」「－2」…，按下後會移除該層以及同方向更外面的各層。點按後畫面會提示加入或移除了哪些地區。比較時可以改用「比較範圍基準」，並用「比較表」看各地區的合計。同時顯示的里最多約 2,500 個。</p>
    <h3>資料</h3>
    <p>人口：<a href="https://www.ris.gov.tw/app/portal/346" target="_blank" rel="noopener">內政部戶政司</a> 戶籍人口統計開放資料（ODRP013 各村里現住人口數、ODRP011 各村里遷入遷出統計），每月自動更新，目前資料到 ${rocLabel(META.end)}。目前期間：${rocLabel(p.start)} → ${rocLabel(p.end)}。</p>
    <p>原始資料與處理程式都公開在 <a href="https://github.com/yyc1217/taiwan-population-heatmap/tree/main/data/raw" target="_blank" rel="noopener">GitHub</a>，可自由下載使用。</p>
    <p>界圖：內政部國土測繪中心 村里界圖（${esc(cache.nation?.source?.file ?? '')}；村里 ${esc(cache[META.villageCounties[0]]?.geo?.source?.file ?? 'VILLAGE_NLSC')}），經 pdmaptw 簡化。依政府資料開放授權條款使用。</p>
    <p class="note">戶籍人口不等於實際居住人口。新設的里在期間起點尚無資料，會顯示為灰色。</p></div>`);
}

// ---------- controls ----------
function syncControls() {
  for (const [id, key] of [['seg-kind', 'kind'], ['seg-unit', 'unit'], ['seg-base', 'base']]) {
    for (const b of $(id).querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.v === state[key]));
  }
  $('sel-period').value = String(state.period);
  const ageMode = state.kind === 'a';
  $('wrap-period').hidden = tl.on || ageMode;
  $('btn-play').hidden = tl.on || ageMode;
  $('seg-unit').querySelector('[data-v="n"]').textContent = ageMode ? '65歲以上' : '人數';
  $('seg-unit').querySelector('[data-v="r"]').textContent = ageMode ? '0–14歲' : '比率';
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
    const towns = Object.keys(TOWNS).filter((t) => t.startsWith(state.county)).sort();
    $('sel-town').innerHTML = `<option value="">選擇鄉鎮市區…</option>${towns.map((t) => `<option value="${t}">${esc(TOWNS[t].n.slice(3))}</option>`).join('')}`;
    $('sel-town').value = state.town ?? '';
  }
  const c = $('crumbs');
  const cname = state.county ? META.counties[state.county].name : '';
  if (!state.county) {
    c.innerHTML = `<span class="cur">台灣人口熱圖</span>`;
  } else if (!state.town) {
    c.innerHTML = `<a href="${hashOf()}">全國</a><span class="sep">›</span><span class="cur">${esc(cname)}</span>`;
  } else {
    c.innerHTML = `<a href="${hashOf()}">全國</a><span class="sep">›</span><a href="${hashOf(state.county)}">${esc(cname)}</a><span class="sep">›</span><span class="cur">${esc(townNameOf(state.town).slice(3))}</span>`;
  }
  if (comparing()) {
    const n = {};
    for (const L of layerInfo()) n[L.d] = L.k;
    const txt = Object.entries(n).map(([d, k]) => `${DIRS[d]}${k > 1 ? `×${k}` : ''}`).join('、');
    const full = layerInfo().map((L) => `${L.label}：${L.names}`).join('\n');
    c.innerHTML += `<span class="plus" title="${esc(full)}">＋${esc(txt)}</span>`;
  }
  const where = state.town ? `${townNameOf(state.town)}各里` : state.county ? `${cname}各里` : '全國鄉鎮市區';
  svg.attr('aria-label', `${where}${METRIC[metric()]}熱圖，${period().label}`);
}

// The hash holds only the place being viewed: #68000 (county) or #68000020 (town), followed by any
// towns added for comparison (#68000020+68000030); filters stay in page state.
function writeHash() {
  const h = hashOf(state.town ?? state.county, state.layers);
  if (decodeURIComponent(location.hash) !== decodeURIComponent(h)) history.replaceState(null, '', h);
}

function readHash() {
  const [place, query = ''] = decodeURIComponent(location.hash.replace(/^#/, '')).split('?');
  const [code, ...layers] = place.split('+');
  // settings: links without them (older links, plain #68000) open with the defaults
  const q = new URLSearchParams(query);
  state.kind = METRIC_OF[q.get('k')] ? q.get('k') : 'p';
  state.unit = ['n', 'r'].includes(q.get('u')) ? q.get('u') : 'n';
  const pi = META.periods.findIndex((x) => x.id === (q.get('p') ?? '5y'));
  state.period = pi >= 0 ? pi : Math.max(0, META.periods.findIndex((x) => x.id === '5y'));
  state.base = ['national', 'county', 'town', 'compare'].includes(q.get('b')) ? q.get('b') : 'national';
  const t = (q.get('tl') ?? '').split('.');
  pendingTl = ['cum', 'step'].includes(t[0]) && ['year', 'month'].includes(t[1]) ? { mode: t[0], step: t[1], frame: Math.max(0, parseInt(t[2], 10) || 0) } : null;
  const cc = code.slice(0, 5);
  state.county = META.villageCounties.includes(cc) ? cc : null;
  state.town = state.county && code.length === 8 && TOWNS[code] ? code : null;
  const own = (t) => (state.town ? t === state.town : t.startsWith(state.county));
  const seen = new Set();
  const ok = (t) => t.length === 8 && TOWNS[t] && META.villageCounties.includes(ccOf(t)) && !own(t) && !seen.has(t) && seen.add(t);
  state.layers = state.county ? layers.map((l) => l.split('.').filter(ok)).filter((l) => l.length) : [];
  state.extra = state.layers.flat();
}

async function go() {
  readHash();
  $('loading').hidden = false;
  try {
    if (state.county) {
      await Promise.all(involvedCounties().filter((cc) => !cache[cc]).map(async (cc) => {
        const [geo, data] = await Promise.all([getJSON(`geo/village-${cc}.json`), getJSON(`data/village/${cc}.json`)]);
        cache[cc] = { geo, data };
      }));
    }
    if (pendingTl || tl.on) await ensureTimeline();
  } catch (e) {
    $('loading').textContent = `載入失敗：${e.message}`;
    return;
  }
  $('loading').hidden = true;
  // the URL says whether playback is open (and at which frame); it opens paused
  if (state.kind === 'a') pendingTl = null;
  if (pendingTl) {
    // navigating while playing keeps playing; a shared link opens paused at its frame
    const same = tl.playing && pendingTl.mode === tl.mode && pendingTl.step === tl.step;
    if (!same) {
      if (tl.playing) tlStop();
      Object.assign(tl, pendingTl, { on: true });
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
  writeHash();
  transform = zoomIdentity;
  svg.call(zoomer.transform, zoomIdentity);
  draw();
  if (tl.on) updateFrameUI();
  if (pendingToast) { showToast(pendingToast); pendingToast = null; }
}

let toastTimer;
function showToast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- playback ----------
// keep the info card above the playback controls and legend while playing
function placeSheet() {
  const h = tl.on ? $('timeline').offsetHeight + $('legend').offsetHeight : 0;
  document.documentElement.style.setProperty('--sheet-bottom', `${h}px`);
}

function updateFrameUI() {
  placeSheet();
  if (!tl.on) return;
  writeHash();
  const frames = tlFrames();
  const [main, sub] = frameLabel(curFrame());
  $('frame-main').textContent = main;
  $('frame-sub').textContent = sub;
  $('tl-slider').max = String(frames.length - 1);
  $('tl-slider').value = String(tl.frame);
  $('tl-slider').setAttribute('aria-valuetext', `${main} ${sub}`);
  $('tl-toggle').textContent = tl.playing ? '❚❚' : '▶';
  $('tl-toggle').setAttribute('aria-label', tl.playing ? '暫停' : '播放');
}

// repaint fills only (no geometry) for a new frame
function recolor() {
  const color = colorFn();
  const m = metric();
  gAreas.selectAll('path.area').each(function (d) {
    if (!d) return; // non-village land
    const c = color(val(recOf(d.code), m));
    this.setAttribute('fill', c ?? 'url(#nodata)');
    this.classList.toggle('nodata', !c);
  });
  drawLegend(color);
  updateFrameUI();
  if (!$('sheet').hidden) {
    if (state.selected) selectArea(state.selected, true);
    else if ($('sheet-body').querySelector('.rank')) openList(true);
    else if ($('sheet-body').querySelector('.cmp-table')) openCompare(true);
  }
}

const frameMs = () => (tl.step === 'year' ? 1200 : 300) / tl.speed;
function tlStop() {
  const was = tl.playing;
  tl.playing = false;
  clearTimeout(tl.timer);
  updateFrameUI();
  if (was) buildCompareButtons();
}
function tlTick() {
  if (!tl.playing) return;
  if (tl.frame >= tlFrames().length - 1) return tlStop();
  tl.frame++;
  recolor();
  tl.timer = setTimeout(tlTick, frameMs());
}
function tlPlay() {
  if (tl.frame >= tlFrames().length - 1) tl.frame = 0;
  tl.playing = true;
  buildCompareButtons();
  recolor();
  tl.timer = setTimeout(tlTick, frameMs());
}
async function tlOpen() {
  $('loading').hidden = false;
  try {
    await ensureTimeline();
  } catch (e) {
    $('loading').textContent = `載入失敗：${e.message}`;
    return;
  }
  $('loading').hidden = true;
  tl.on = true;
  tl.frame = 0;
  syncControls();
  draw();
  tlPlay();
}
function tlClose() {
  tl.on = false;
  tlStop();
  $('frame-label').hidden = true;
  placeSheet();
  rerender();
}

function rerender() {
  syncControls();
  writeHash();
  draw();
  if (!$('sheet').hidden) {
    if (state.selected) selectArea(state.selected);
    else if ($('sheet-body').querySelector('.rank')) openList();
    else if ($('sheet-body').querySelector('.cmp-table')) openCompare();
  }
}

async function init() {
  [META, TOWNS, cache.nation] = await Promise.all([getJSON('data/meta.json'), getJSON('data/towns.json'), getJSON('geo/towns.json')]);
  // default period: 近 5 年 (falls back to the first period if the data is too short)
  state.period = Math.max(0, META.periods.findIndex((p) => p.id === '5y'));
  $('sel-period').innerHTML = META.periods.map((p, i) => `<option value="${i}">${esc(p.label)}</option>`).join('');

  for (const [id, key] of [['seg-kind', 'kind'], ['seg-unit', 'unit']]) {
    $(id).addEventListener('click', (e) => {
      const v = e.target.closest('button')?.dataset.v;
      if (!v || v === state[key]) return;
      state[key] = v;
      // the age structure is a single month: leave playback
      if (state.kind === 'a' && tl.on) { tl.on = false; tlStop(); $('frame-label').hidden = true; placeSheet(); }
      rerender();
    });
  }
  $('seg-base').addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (v && v !== state.base) { state.base = v; rerender(); }
  });
  // county picker: north to south, roughly as people list them
  const ORDER = ['63000', '65000', '10017', '68000', '10004', '10018', '10005', '66000', '10007', '10008', '10009', '10010', '10020', '67000', '64000', '10013', '10002', '10015', '10014', '10016', '09020', '09007'];
  const ccs = [...ORDER.filter((c) => META.villageCounties.includes(c)), ...META.villageCounties.filter((c) => !ORDER.includes(c))];
  $('sel-county').innerHTML = `<option value="">選擇縣市…</option>${ccs.map((c) => `<option value="${c}">${esc(META.counties[c].name)}</option>`).join('')}`;
  $('sel-county').addEventListener('change', (e) => { if (e.target.value) location.hash = hashOf(e.target.value); });
  $('sel-town').addEventListener('change', (e) => { location.hash = hashOf(e.target.value || state.county); });
  $('sel-period').addEventListener('change', (e) => { state.period = +e.target.value; rerender(); });
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet-body').addEventListener('click', (e) => {
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) { location.hash = hashOf(goBtn.dataset.go); return; }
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
  addEventListener('hashchange', go);
  let t;
  addEventListener('resize', () => { clearTimeout(t); t = setTimeout(draw, 150); });
  await go();
}

init().catch((e) => { $('loading').textContent = `載入失敗：${e.message}`; });
