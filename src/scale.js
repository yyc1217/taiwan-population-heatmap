// Colour scales: limits for the current metric / baseline, and the diverging colour function.
import { interpolateLab, piecewise } from 'd3-interpolate';
import { RAMPS, isAge, isBirth, val } from './constants.js';
import { ageChange, base, cache, metric, niceCeil, pct, period, scaleCache, shownTowns, shownVillages, state, store, tl, tlCache } from './state.js';
import { ageSeriesOf, seriesOf, tlBase, tlFrames, tlRec } from './timeline.js';

// p5 / p95 of a set of records (population ≥ 200); births also get a centre: the median count,
// or the overall birth rate of the set (rates weighted by population)
function localScale(recs, m) {
  const ok = recs.filter((r) => r && r[0] >= 200);
  const vals = ok.map((r) => val(r, m)).filter((v) => v != null && !Number.isNaN(v)).sort((a, b) => a - b);
  const sc = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
  if (m === 'b') sc.c = pct(vals, 0.5);
  if (m === 'br') {
    const w = ok.reduce((t, r) => t + r[0], 0);
    sc.c = w ? ok.reduce((t, r) => t + val(r, m) * r[0], 0) / w : 0;
  }
  return sc;
}

export function currentScale() {
  const m = metric();
  if (isAge(m)) return ageScale();
  if (tl.on) return tlScale();
  const pid = period().id;
  if (!state.county) return store.META.scales.town[pid][m];
  if (base() === 'town' || base() === 'compare') return localScale(shownVillages().map(([, d]) => d.v[state.period]), m);
  const key = base() === 'national' ? 'national' : state.county;
  return store.META.scales.village[key][pid][m];
}

// age structure: latest shares, their change over a period, or their change during playback
export function ageScale() {
  const m = metric();
  const level = state.county ? 'village' : 'town';
  const local = () => (base() === 'county' ? Object.entries(cache[state.county].data) : shownVillages());
  if (!ageChange()) {
    if (!state.county) return store.META.age.scales.town[m];
    if (base() === 'national') return store.META.age.scales.village[m];
    return localScale(local().map(([, d]) => ageRecOf(d)), m);
  }
  if (!tl.on) {
    const pid = period().id;
    if (!state.county || base() === 'national') return store.META.age.change[pid]?.[level]?.[m] ?? { lo: -0.01, hi: 0.01 };
    return localScale(local().map(([, d]) => ageRecOf(d)), m);
  }
  if (!state.county || base() === 'national') return store.TLMETA.ageScales[level][tl.mode][m];
  // playback, local baseline: last frame (累計) or every year pooled (當期)
  const key = ['age', state.county, base(), base() === 'county' ? '' : [...shownTowns()].sort().join(','), tl.mode, m].join('|');
  if (scaleCache[key]) return scaleCache[key];
  const vals = [];
  for (const [c] of local()) {
    const ser = ageSeriesOf(c);
    const pts = (ser ?? []).map((a, i) => [i, a]).filter(([, a]) => a && a[0] > 0);
    const pairs = tl.mode === 'cum' ? (pts.length > 1 ? [[pts[0][1], pts.at(-1)[1]]] : []) : pts.slice(1).map(([, a], i) => [pts[i][1], a]);
    for (const [a0, a1] of pairs) if (a0[0] >= 200) vals.push((m === 'o' ? a1[1] / a1[0] - a0[1] / a0[0] : a1[2] / a1[0] - a0[2] / a0[0]));
  }
  vals.sort((a, b) => a - b);
  return (scaleCache[key] = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) });
}

// age record of a village's data for the current (non-playback) view
function ageRecOf(d) {
  const a = d.a;
  if (!a || !(a[0] > 0)) return null;
  if (!ageChange()) return [a[0], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, a[1] / a[0], a[2] / a[0]];
  const a0 = d.ah?.[state.period];
  if (!a0 || !(a0[0] > 0)) return null;
  return [a0[0], 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, a[1] / a[0] - a0[1] / a0[0], a[2] / a[0] - a0[2] / a0[0]];
}

// two significant digits: 151.2 -> 150, 15120 -> 15000
const sig2 = (v) => {
  if (!(v > 0)) return v;
  const p = 10 ** (Math.floor(Math.log10(v)) - 1);
  return Math.round(v / p) * p;
};

export function colorFn() {
  const r = RAMPS;
  const m = metric();
  // quantities that cannot be negative (births, age shares) run along one sequential red ramp:
  // its lower half below the centre, upper half above. Changes keep blue (down) – red (up).
  const seqI = isBirth(m) || (isAge(m) && !ageChange()) ? piecewise(interpolateLab, r.seq) : null;
  const coldI = seqI ? (t) => seqI(t / 2) : piecewise(interpolateLab, [...r.cold, r.mid]);
  const hotI = seqI ? (t) => seqI(0.5 + t / 2) : piecewise(interpolateLab, [r.mid, ...r.hot]);
  const sc = currentScale();
  let { lo, hi } = sc;
  let center = 0;
  let logScale = false;
  if (isAge(m) && !ageChange()) {
    // shares diverge from the national share; limits rounded out to whole percent
    // symmetric around it, so equal distances get equally deep colours
    center = store.META.age.avg[m];
    const r = Math.max(Math.ceil(Math.max(center - lo, hi - center) * 100) / 100, 0.01);
    lo = Math.max(center - r, 0);
    hi = center + r;
  } else if (isBirth(m)) {
    // births centre on the typical value of the baseline (median count / overall rate)
    // the rate is symmetric around the average (it stays far from 0); counts are skewed (a few
    // towns have most births) and cannot go below 0, so their two sides keep their own limits
    center = sc.c ?? (lo + hi) / 2;
    if (m === 'br') {
      const r = Math.max(Math.ceil(Math.max(center - lo, hi - center)), 1);
      lo = Math.max(center - r, 0);
      hi = center + r;
    } else {
      // counts: log scale, symmetric around the median in ratio terms (÷10 is as blue as ×10 is red)
      center = Math.max(center, 1);
      const f = Math.min(niceCeil(Math.max(hi / center, lo > 0 ? center / lo : 1, 2)), 1000);
      lo = sig2(center / f);
      hi = sig2(center * f);
      logScale = true;
    }
  } else {
    // symmetric around 0: a loss of 1,200 is as deep blue as a gain of 1,200 is red
    const r = niceCeil(Math.max(-lo, hi, 1e-4));
    lo = -r;
    hi = r;
  }
  // position on the ramp is measured in log space for the log scale (counts ≤ lo are all deepest blue)
  const tf = logScale ? (v) => Math.log(Math.max(v, lo)) : (v) => v;
  const [tl0, tc, th] = [tf(lo), tf(center), tf(hi)];
  const fn = (v) => {
    if (v == null || Number.isNaN(v)) return null;
    const d = tf(v) - tc;
    if (d < 0) return coldI(1 - Math.min(d / (tl0 - tc), 1));
    return hotI(Math.min(d / (th - tc), 1));
  };
  fn.lo = lo;
  fn.hi = hi;
  fn.center = center;
  fn.log = logScale;
  fn.coldI = coldI;
  fn.hotI = hotI;
  return fn;
}

// fixed scale for the whole animation: national ones are precomputed, county / town ones here
export function tlScale() {
  const m = metric();
  if (!state.county) return store.TLMETA.scales.town[tl.mode][tl.step][m];
  if (base() === 'national') return store.TLMETA.scales.village[tl.mode][tl.step][m];
  const key = [state.county, base(), base() === 'county' ? '' : [...shownTowns()].sort().join(','), tl.mode, tl.step, m].join('|');
  if (scaleCache[key]) return scaleCache[key];
  const sers = base() === 'county'
    ? Object.values(tlCache[state.county])
    : shownVillages().map(([c]) => seriesOf(c)).filter(Boolean);
  const frames = tl.mode === 'cum' ? [tlFrames().at(-1)] : tlFrames();
  const recs = [];
  for (const [fm, q] of frames) for (const se of sers) recs.push(tlRec(se, fm, tlBase(se, q)));
  return (scaleCache[key] = localScale(recs, m));
}
