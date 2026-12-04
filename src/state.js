// Shared state (page state, playback state, caches, the mutable store) and helpers that read it.
import { zoomIdentity } from 'd3-zoom';
import { METRIC, METRIC_OF, hasLevel, isAge, isCount, isShare, yearlyKind } from './constants.js';

export const state = {
  county: null, // null = national view, else county code e.g. "68000"
  town: null, // town code e.g. "68000020" when viewing one town's villages
  layers: [], // comparison layers in the order added: each one [+] tap = a list of town codes
  extra: [], // all compared towns (layers flattened)
  kind: 'p', // p: 人口增加, s: 社會增加, z: 自然增加, a: 年齡結構
  unit: 'n', // n: 人數, r: 比率 (年齡結構: n = 65歲以上, r = 0–14歲)
  period: 0,
  base: 'national', // national | county | town — national by default so every county shares one colour scale
  selected: null,
  sort: 'desc',
  labels: true, // show county / town / village names on the map
  fade: false, // fade the rates of small villages (the viewer's choice, off by default)
  ageLatest: false, // 年齡結構: the latest shares (true) or their change over the period (false)
};

// remember the name toggle per viewer; storage may be unavailable (private mode etc.)
try { if (localStorage.getItem('labels') === '0') state.labels = false; } catch {}

// playback: 累計 (cum, change since the first month) or 當期 (step, change since the previous frame)
export const tl = { on: false, mode: 'cum', step: 'year', speed: 1, frame: 0, playing: false, timer: null };

export const cache = {};

export const tlCache = {};

 // decoded monthly series: 'towns' (national) or county code -> {code: {i, P, S, A}}
export const scaleCache = {};

// mutable values shared between modules (assign as store.X)
export const store = {
  META: null, // data/meta.json
  TOWNS: null, // data/towns.json
  TLMETA: null, // data/timeline/meta.json (loaded on demand)
  transform: zoomIdentity, // current zoom transform
  currentFeatures: [], // features drawn by the last draw()
  pendingToast: null, // message shown after a +/- navigation
  cmpView: null, // projection and +/- buttons of the last draw
  NB: null, // town adjacency and centroids (computed once)
  pendingTl: null, // playback state requested by the URL, applied once the data is loaded
};

 // cap on villages drawn at once while comparing

export const $ = (id) => document.getElementById(id);

export const fmtPct = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1)}%`);

export const fmtInt = (v) => (v == null ? '—' : v.toLocaleString('zh-TW'));

export const fmtDelta = (v) => {
  if (v == null) return '—';
  const r = Math.round(v);
  return `${r > 0 ? '+' : r < 0 ? '−' : '±'}${Math.abs(r).toLocaleString('zh-TW')}`;
};

export const period = () => store.META.periods[state.period];

export const metric = () => METRIC_OF[state.kind][state.unit];

export const fmtShare = (v) => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
// change of a share, in percentage points
export const fmtPts = (v, digits = 1) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v * 100).toFixed(digits)}%`); // share-point change, written as %
export const fmtRate = (v) => (v == null ? '—' : `${v.toFixed(1)}‰`);
// 年齡結構 shows a change (period / playback) rather than the latest shares
export const ageChange = () => yearlyKind(state.kind) && (tl.on || !state.ageLatest);
export const metricLabel = (m = metric()) => (hasLevel(m) && ageChange() ? `${METRIC[m]}變化` : m === 'b' && tl.on ? '年均出生數' : METRIC[m]);
// people per household, or its change
// aging index (65+ per 100 aged 0–14) and median age, or their change
const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±');
const fmtAi = (v, signed) => (v == null ? '—' : `${signed ? sgn(Math.round(v)) : ''}${Math.abs(Math.round(v))}`);
const fmtMa = (v, signed) => (v == null ? '—' : `${signed ? sgn(v) : ''}${Math.abs(v).toFixed(1)} 歲`);
const fmtHp = (v, signed) => (v == null ? '—' : `${signed ? (v > 0 ? '+' : v < 0 ? '−' : '±') : ''}${Math.abs(v).toFixed(2)} 人`);

export const fmtVal = (v, m = metric()) =>
  m === 'hp' ? fmtHp(v, ageChange()) : m === 'ai' ? fmtAi(v, ageChange()) : m === 'ma' ? fmtMa(v, ageChange()) : m === 'b' ? fmtInt(v == null ? v : Math.round(v)) : m === 'br' || m === 'gf' ? fmtRate(v) : isAge(m) ? (ageChange() ? fmtPts(v) : fmtShare(v)) : isCount(m) ? fmtDelta(v) : fmtPct(v);

// legend limits are rounded, so print them without a trailing ".0"
export const fmtLimit = (v, m = metric()) =>
  m === 'hp' ? fmtHp(+v.toFixed(2), ageChange()) : m === 'ai' ? fmtAi(v, ageChange()) : m === 'ma' ? fmtMa(+v.toFixed(1), ageChange()) : m === 'b' ? fmtInt(Math.round(v)) : m === 'br' || m === 'gf' ? `${+v.toFixed(1)}‰` : isAge(m) ? (ageChange() ? fmtPts(v, Number.isInteger(+(v * 100).toFixed(1)) ? 0 : 1) : `${Math.round(v * 100)}%`) : isCount(m) ? fmtDelta(v) : fmtPct(v).replace('.0%', '%');

export const rocLabel = (ym) => `${+ym.slice(0, -2)}年${+ym.slice(-2)}月`;

export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export const townOf = (code) => code.slice(0, 8);

export const ccOf = (code) => code.slice(0, 5);

export const comparing = () => !!state.county && state.extra.length > 0;

// colour-scale baseline in effect: while comparing, county/town baselines become the compared area
export function base() {
  const b = state.base;
  if (comparing()) return b === 'national' ? 'national' : 'compare';
  if (b === 'compare') return 'county';
  if (b === 'town' && !state.town) return 'county';
  return b;
}

// counties whose villages are on screen, and the towns shown
export const involvedCounties = () => [...new Set([state.county, ...state.extra.map(ccOf)])];

export function shownTowns() {
  const s = new Set(state.extra);
  if (state.town) s.add(state.town);
  else for (const t of Object.keys(store.TOWNS)) if (t.startsWith(state.county)) s.add(t);
  return s;
}

export const dataOf = (code) => cache[ccOf(code)]?.data[code];

// villages on screen (county / town views), as [code, data]
export function shownVillages() {
  const towns = shownTowns();
  const out = [];
  for (const cc of involvedCounties()) for (const [c, d] of Object.entries(cache[cc]?.data ?? {})) if (towns.has(townOf(c))) out.push([c, d]);
  return out;
}

// 5th / 95th percentile, as build_data.py computes them for the national and county scales
export function pct(vals, q) {
  if (!vals.length) return 0;
  const i = (vals.length - 1) * q, lo = Math.floor(i), hi = Math.min(lo + 1, vals.length - 1);
  return vals[lo] + (vals[hi] - vals[lo]) * (i - lo);
}

// round a positive limit up to an easy-to-read value: 352 -> 400, 5,927 -> 6,000, 12.5% -> 15%
export function niceCeil(x) {
  if (!(x > 0)) return x;
  const mag = 10 ** Math.floor(Math.log10(x));
  const step = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((k) => k * mag >= x * (1 - 1e-9));
  return step * mag;
}

// pages live at /taiwan-population-heatmap/<縣市>/<鄉鎮>/, so data is fetched from the site root.
// Anywhere else (the single-file preview) the app routes by hash and fetches next to the page.
export const PATH_MODE = location.pathname.startsWith(import.meta.env.BASE_URL);
export const ROOT = PATH_MODE ? import.meta.env.BASE_URL : '';

export async function getJSON(url) {
  const r = await fetch(ROOT + url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
