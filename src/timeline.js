// Playback data: decoding monthly series, frames, and records for a frame.
import { GF_MIN_WOMEN, isBirth, yearlyKind } from './constants.js';
import { ccOf, comparing, getJSON, involvedCounties, metric, rocLabel, state, store, tl, tlCache } from './state.js';

// Encoded series (see scripts/build_timeline.py): i = first month index, p = [P[i], ΔP...],
// s = monthly net migration from month i+1, a = sparse boundary transfers [[k, n]].
export function decodeSeries(e) {
  const N = store.TLMETA.months.length;
  const P = new Array(N).fill(null), S = new Array(N).fill(0), A = new Array(N).fill(0);
  let x = 0;
  e.p.forEach((d, k) => { x = k ? x + d : d; P[e.i + k] = x; });
  const s = new Array(N).fill(0), a = new Array(N).fill(0);
  e.s.forEach((v, k) => { s[e.i + 1 + k] = v; });
  for (const [k, v] of e.a) a[k] = v;
  // births / deaths per month (b / d), kept as cumulative counts
  const B = new Array(N).fill(0), D = new Array(N).fill(0);
  const bm = new Array(N).fill(0), dm = new Array(N).fill(0);
  (e.b ?? []).forEach((v, k) => { bm[e.i + 1 + k] = v; });
  (e.d ?? []).forEach((v, k) => { dm[e.i + 1 + k] = v; });
  for (let k = 1; k < N; k++) {
    S[k] = S[k - 1] + s[k]; A[k] = A[k - 1] + a[k];
    B[k] = B[k - 1] + bm[k]; D[k] = D[k - 1] + dm[k];
  }
  return { i: e.i, P, S, A, B, D };
}

export async function ensureTimeline() {
  if (!store.TLMETA) store.TLMETA = await getJSON('data/timeline/meta.json');
  // national towns are also needed for the comparison table
  const keys = !state.county ? ['towns'] : [...involvedCounties(), ...(comparing() ? ['towns'] : [])];
  await Promise.all(keys.filter((k) => !tlCache[k]).map(async (key) => {
    const raw = await getJSON(`data/timeline/${key}.json`);
    const out = {};
    for (const [c, e] of Object.entries(raw)) if (e) out[c] = decodeSeries(e);
    tlCache[key] = out;
  }));
  // yearly age structure, only for 年齡結構
  if (yearlyKind(state.kind) || metric() === 'gf') {
    await Promise.all(keys.filter((k) => !tlCache[`age:${k}`]).map(async (key) => {
      tlCache[`age:${key}`] = await getJSON(`data/timeline/age/${key}.json`);
    }));
  }
}

// [population, 65+, 0–14] per year (aligned to TLMETA.ageMonths) for a village or a town
export const ageSeriesOf = (code) => tlCache[`age:${state.county ? ccOf(code) : 'towns'}`]?.[code];

export const seriesOf = (code) => (state.county ? tlCache[ccOf(code)] : tlCache.towns)?.[code];

// frames as [month index, previous frame's month index]; must match build_timeline.py
export const framesCache = {};

export function tlFrames(step = tl.step) {
  if (framesCache[step]) return framesCache[step];
  const ms = store.TLMETA.months, n = ms.length;
  let f;
  if (step === 'month') f = ms.slice(1).map((_, j) => [j + 1, j]);
  else {
    const ends = [];
    for (let k = 1; k < n; k++) if (ms[k].endsWith('12') || k === n - 1) ends.push(k);
    f = ends.map((k, j) => [k, j ? ends[j - 1] : 0]);
  }
  return (framesCache[step] = f);
}

export const curFrame = () => tlFrames()[Math.min(tl.frame, tlFrames().length - 1)];

export const tlBase = (se, q) => (tl.mode === 'cum' ? se.i : q);

// a record shaped like the period records: [ps, pe, nat, soc, adj, g, s, births, br, deaths],
// plus births a year (10): cumulative counts would only grow, so playback colours births per year
export function tlRec(se, m, b) {
  if (b == null || m < b) return null;
  const pb = se.P[b], pm = se.P[m];
  if (pb == null || pm == null || pb <= 0) return null;
  const adj = se.A[m] - se.A[b], soc = se.S[m] - se.S[b];
  const born = se.B[m] - se.B[b], died = se.D[m] - se.D[b];
  const br = m > b ? (born * 1000 * 12) / pb / (m - b) : 0; // births per 1,000 a year
  return [pb, pm, pm - pb - soc - adj, soc, adj, (pm - pb - adj) / pb, soc / pb, born, br, died, m > b ? (born * 12) / (m - b) : 0];
}

// the general fertility rate of a playback record: births between the frames ÷ women aged 15–49 (the
// average of both years; the later one across a boundary change) ÷ years. Needs the yearly data.
export function withGf(rec, code, m, b) {
  if (!rec) return rec;
  const ks = store.TLMETA.ageMonths, ser = ageSeriesOf(code);
  const i = ks.indexOf(m), j = ks.indexOf(b);
  const a1 = ser?.[i], a0 = ser?.[j];
  let gf = null;
  if (i >= 0 && j >= 0 && a1 && a0 && m > b) {
    const wf = a1[6] === a0[6] ? (a1[4] + a0[4]) / 2 : a1[4];
    if (wf >= GF_MIN_WOMEN) gf = (rec[7] * 1000) / wf / ((m - b) / 12);
  }
  const r = rec.slice();
  r[11] = gf;
  return r;
}

export function frameLabel([m, q]) {
  const ms = store.TLMETA.months, y = +ms[m].slice(0, -2), mo = +ms[m].slice(-2);
  const since = `自${rocLabel(ms[0])}起累計`;
  const chg = isBirth(metric()) ? '' : '增減'; // births only count up
  if (tl.step === 'month') return [`${y}年${mo}月`, tl.mode === 'cum' ? since : `當月${chg}`];
  if (tl.mode === 'cum') return [mo === 12 ? `${y}年底` : `${y}年${mo}月`, since];
  const qy = +ms[q].slice(0, -2), from = qy === y ? +ms[q].slice(-2) + 1 : 1;
  return [from === 1 && mo === 12 ? `${y}年` : `${y}年${from}–${mo}月`, `當年${chg}`];
}
