// Fixed values and pure helpers: metric definitions, map insets, colour ramps, geometry helpers.
import { geoArea, geoCentroid } from 'd3-geo';

export const F = { ps: 0, pe: 1, nat: 2, soc: 3, adj: 4, g: 5, s: 6 };

export const METRIC = { b: '出生數', br: '出生率',  n: '人口增加數', g: '人口增長率', c: '社會增加數', s: '社會增加率', z: '自然增加數', x: '自然增加率', o: '65歲以上人口比例', y: '0–14歲人口比例', w: '15–64歲人口比例', d: '扶養比', hn: '戶數增加數', hg: '戶數增加率', hp: '平均每戶人數', gf: '一般生育率', ai: '老化指數', ma: '年齡中位數' };

// kind × unit -> metric; for the age structure (a) the "unit" picks the age group
export const METRIC_OF = { p: { n: 'n', r: 'g' }, s: { n: 'c', r: 's' }, z: { n: 'z', r: 'x' }, b: { n: 'b', r: 'br', f: 'gf' }, a: { n: 'o', r: 'y', w: 'w', d: 'd', i: 'ai', m: 'ma' }, h: { n: 'hn', r: 'hg', p: 'hp' } };

export const isCount = (m) => m === 'n' || m === 'c' || m === 'z' || m === 'hn';

// rates (everything but counts): small populations swing them by a few people, so on village maps
// their colours fade toward the neutral grey: full colour from RATE_FADE.full people, down to
// RATE_FADE.floor at RATE_FADE.min people and below (log scale in between)
export const isRate = (m) => !isCount(m) && m !== 'b';
export const RATE_FADE = { full: 1000, min: 300, floor: 0.1 };
export const fadeOf = (pop) => {
  if (!(pop > 0)) return 1;
  if (pop >= RATE_FADE.full) return 1;
  const t = Math.max(0, Math.log(pop / RATE_FADE.min) / Math.log(RATE_FADE.full / RATE_FADE.min));
  return RATE_FADE.floor + (1 - RATE_FADE.floor) * t;
};

export const isAge = (m) => m === 'o' || m === 'y' || m === 'w' || m === 'd' || m === 'ai' || m === 'ma';
// age-structure metrics that are shares (shown as %): the age groups and the dependency ratio
export const isShare = (m) => m === 'o' || m === 'y' || m === 'w' || m === 'd';

// households (戶數): change in count / rate, and people per household; from the same yearly data
export const isHouse = (m) => m === 'hn' || m === 'hg' || m === 'hp';
// metrics from the yearly ODRP014 data (age structure, households), and their themes
export const isYearly = (m) => isAge(m) || isHouse(m);
export const yearlyKind = (k) => k === 'a' || k === 'h';
// metrics with a latest level (the others only have a change)
export const hasLevel = (m) => isAge(m) || m === 'hp';

// from [population, 65+, 0–14]: the share of an age group (o = 65+, y = 0–14, w = 15–64, the rest),
// or d, the dependency ratio (0–14 + 65+) ÷ 15–64 (null without anyone aged 15–64)
export const ageShare = (a, m) => {
  const work = a[0] - a[1] - a[2];
  if (m === 'd') return work > 0 ? (a[1] + a[2]) / work : null;
  if (m === 'hp') return a[3] > 0 ? a[0] / a[3] : null;
  if (m === 'ai') return a[2] > 0 ? (a[1] / a[2]) * 100 : null; // aging index: 65+ per 100 aged 0–14
  if (m === 'ma') return a[5] ?? null; // median age
  return (m === 'o' ? a[1] : m === 'y' ? a[2] : work) / a[0];
};

// births: count and crude birth rate (‰ a year); never negative, so coloured around a typical value
export const isBirth = (m) => m === 'b' || m === 'br' || m === 'gf';
// general fertility rate: births per 1,000 women aged 15–49 a year; left out under this many women
export const GF_MIN_WOMEN = 100;

// value of metric m for a packed record [ps, pe, nat, soc, adj, g, s, births, birth rate, deaths]
// (age records: see ageRec)
// z / x: natural increase (births − deaths, rec[2]) and its rate
export const val = (rec, m) => {
  if (rec == null) return null;
  switch (m) {
    case 'n': return rec[1] - rec[0] - rec[4];
    case 'c': return rec[3];
    case 'z': return rec[2];
    case 'x': return rec[2] / rec[0];
    case 'b': return rec[10] ?? rec[7]; // playback records: births a year
    case 'br': return rec[8];
    case 'gf': return rec[11] ?? null;
    case 'o': return rec[11];
    case 'y': return rec[12];
    case 'w': return rec[19];
    case 'd': return rec[23];
    case 'hn': return rec[33];
    case 'hg': return rec[34];
    case 'hp': return rec[35];
    case 'ai': return rec[40];
    case 'ma': return rec[43];
    default: return rec[F[m]];
  }
};

// age record from [population, 65+, 0–14], shaped like a period record so lists and ranks work:
// [11] / [12] are the 65+ / 0–14 shares, or, given a base [population, 65+, 0–14], their change
// in share points; [13] [14] counts; [15] [16] shares now; [17] [18] shares at the base;
// 15–64: [19] share (or change), [20] count, [21] share now, [22] share at the base;
// dependency ratio: [23] ratio (or change), [24] now, [25] at the base;
// yearly arrays: [population, 65+, 0–14, households, women 15–49, median age (, boundary changes so far,
// playback only)]
// households (a[3]; a[6] counts boundary changes so far): [33] change in households,
// [34] its rate, [35] people per household (or its change), [36] households now, [37] at the base,
// [38] people per household now, [39] at the base; aging index [40] (or its change) [41] now [42] at
// the base; median age [43] (or its change) [44] now [45] at the base. Changes are null where the households are
// unknown or the boundary changed in between (the land moved, and its households with it).
export function ageRec(a, a0) {
  if (!a || !(a[0] > 0)) return null;
  const o = a[1] / a[0], y = a[2] / a[0], w = ageShare(a, 'w'), nw = a[0] - a[1] - a[2], d = ageShare(a, 'd');
  const hh = a[3] ?? null, hp = ageShare(a, 'hp'), ai = ageShare(a, 'ai'), ma = ageShare(a, 'ma');
  if (a0 === undefined) return [a[0], a[0], 0, 0, 0, 0, 0, 0, 0, 0, 0, o, y, a[1], a[2], o, y, null, null, w, nw, w, null, d, d, null, 0, 0, 0, 0, 0, 0, 0, null, null, hp, hh, null, hp, null, ai, ai, null, ma, ma, null];
  if (!a0 || !(a0[0] > 0)) return null; // no base: change unknown
  const o0 = a0[1] / a0[0], y0 = a0[2] / a0[0], w0 = ageShare(a0, 'w'), d0 = ageShare(a0, 'd');
  const hh0 = a0[3] ?? null, hp0 = ageShare(a0, 'hp'), ai0 = ageShare(a0, 'ai'), ma0 = ageShare(a0, 'ma');
  const diff = (x, x0) => (x == null || x0 == null ? null : x - x0);
  const hok = hh > 0 && hh0 > 0 && (a[6] == null || a0[6] == null || a[6] === a0[6]);
  return [a0[0], a[0], 0, 0, 0, 0, 0, 0, 0, 0, 0, o - o0, y - y0, a[1], a[2], o, y, o0, y0, w - w0, nw, w, w0, d == null || d0 == null ? null : d - d0, d, d0,
    0, 0, 0, 0, 0, 0, 0, hok ? hh - hh0 : null, hok ? (hh - hh0) / hh0 : null, hok ? hp - hp0 : null, hh, hok ? hh0 : null, hp, hok ? hp0 : null,
    diff(ai, ai0), ai, ai0, diff(ma, ma0), ma, ma0];
}

export const INSETS = { '09007': '連江縣', '09020': '金門縣', '10016': '澎湖縣' };
// top to bottom on the national map, with each box's height relative to the others
// (an explicit list: object keys like '10016' would otherwise come first)
export const INSET_BOXES = [['09007', 1], ['09020', 1.3], ['10016', 1.5]];
// cells inside a national inset box where they differ from the county map: 金門縣 with 烏坵 in a cell
// of its own (烏坵 lies far off, near the main island)
export const INSET_PANELS = {
  '09020': [
    { name: '金門', towns: ['09020010', '09020020', '09020030', '09020040', '09020050'], wide: true },
    { name: '烏坵', towns: ['09020060'] },
  ],
};

export const IN_MAIN = new Set(); // towns of the inset counties drawn in place on the main map (none)

 // 烏坵鄉 sits far from Kinmen; draw it in place on the main map
export const inInset = (code) => !IN_MAIN.has(code) && INSETS[code.slice(0, 5)];

// Far-off towns drawn in an inset box on a county map
export const COUNTY_INSETS = { '09020': { town: '09020060', label: '烏坵鄉' } };

// island counties whose county map is shown as panels (small multiples), each fitted to its own cell.
// null: one panel per town. A list: panels of towns; `wide` panels take a whole row.
export const PANEL_COUNTIES = {
  '09007': null, // 連江縣：南竿、北竿、莒光、東引
  '10016': [ // 澎湖縣：the bridged main islands together, the far southern islands apart
    { name: '澎湖本島', towns: ['10016010', '10016020', '10016030', '10016040'], wide: true },
    { name: '望安鄉', towns: ['10016050'] },
    { name: '七美鄉', towns: ['10016060'] },
  ],
};
export const isVillageCode = (code) => /^\d+$/.test(code);

// the largest polygon of a (Multi)Polygon feature, for label placement
export function mainPart(f) {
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
export function fitShape(features) {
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
export const MAIN_EXTENT = { type: 'MultiPoint', coordinates: [[119.3, 21.88], [122.05, 25.32]] };

// Diverging blue <-> red, neutral gray midpoint; equal steps per arm.
// Extremes are darkest; near-zero recedes to the light surface.
export const RAMPS = {
  cold: ['#0e3d7e', '#1b64be', '#338ced', '#84b9f3', '#cce3fd'],
  mid: '#efefef',
  // rates: indigo (down) – orange (up), and one orange for rates without a sign
  // (indigo, not green: green and orange look alike to red–green colour-blind readers)
  rateCold: ['#1c1a5e', '#3a3a9e', '#6a6fc9', '#a6abe3', '#d9dcf5'],
  rateHot: ['#fde0c2', '#fbb06a', '#ef7d24', '#c85a0c', '#7f3608'],
  rateSeq: ['#fff3e6', '#fdd9b4', '#fbb06a', '#ef7d24', '#c85a0c', '#963f07', '#5e2604'],
  hot: ['#fdd5cf', '#f59a8a', '#e5574a', '#c0302a', '#7f1d1d'],
  // births: one red from light (fewest) to dark (most), so blue never reads as "negative" there
  seq: ['#fef3ef', '#fdd5cf', '#f8b0a3', '#f08068', '#e5574a', '#c0302a', '#7f1d1d'],
};

 // projection and +/- button groups of the last draw (for placing buttons on zoom)
export const MAX_VILLAGES = 2500;

// county / town maps keep clear of the +/- buttons around the edge (and the tools on the right)
export const RING = 40, TOOLS = 64;

