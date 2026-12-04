// Colour scales: limits for the current metric / baseline, and the diverging colour function.
import { interpolateLab, piecewise } from 'd3-interpolate';
import { RAMPS, ageRec, fadeOf, hasLevel, isAge, isBirth, isRate, isYearly, val } from './constants.js';
import { ageChange, base, cache, metric, niceCeil, pct, period, scaleCache, shownTowns, shownVillages, state, store, tl, tlCache } from './state.js';
import { ageSeriesOf, seriesOf, tlBase, tlFrames, tlRec, withGf } from './timeline.js';

// p5 / p95 of a set of records (population ≥ 200); births also get a centre: the median count,
// or the overall birth rate of the set (rates weighted by population)
function localScale(recs, m) {
  const ok = recs.filter((r) => r && r[0] >= 200);
  const vals = ok.map((r) => val(r, m)).filter((v) => v != null && !Number.isNaN(v)).sort((a, b) => a - b);
  const sc = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
  if (m === 'b') sc.c = pct(vals, 0.5);
  if (m === 'br' || m === 'gf') {
    const w = ok.reduce((t, r) => t + r[0], 0);
    sc.c = w ? ok.reduce((t, r) => t + val(r, m) * r[0], 0) / w : 0;
  }
  return sc;
}

export function currentScale() {
  const m = metric();
  if (isYearly(m)) return ageScale();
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
    for (const [a0, a1] of pairs) if (a0[0] >= 200) {
      const v = val(ageRec(a1, a0), m);
      if (v != null) vals.push(v);
    }
  }
  vals.sort((a, b) => a - b);
  return (scaleCache[key] = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) });
}

// age record of a village's data for the current (non-playback) view
function ageRecOf(d) {
  return ageChange() ? ageRec(d.a, d.ah?.[state.period] ?? null) : ageRec(d.a);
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
  // births and age structure (shares and their changes) run along one sequential red ramp:
  // its lower half below the centre, upper half above. Population changes keep blue – red.
  const seqI = isBirth(m) || isAge(m) || m === 'hp' ? piecewise(interpolateLab, isRate(m) ? r.rateSeq : r.seq) : null;
  const io = !seqI && isRate(m); // rates with a sign: indigo (down) – orange (up)
  const coldI = seqI ? (t) => seqI(t / 2) : piecewise(interpolateLab, [...(io ? r.rateCold : r.cold), r.mid]);
  const hotI = seqI ? (t) => seqI(0.5 + t / 2) : piecewise(interpolateLab, [r.mid, ...(io ? r.rateHot : r.hot)]);
  const sc = currentScale();
  let { lo, hi } = sc;
  let center = 0;
  let logScale = false;
  if (m === 'ai' && !ageChange()) {
    // aging index: very skewed (a few villages have almost no children), so a log scale around the
    // national index, like birth counts (÷3 as light as ×3 is dark)
    center = store.META.age.avg.ai;
    const f = Math.min(niceCeil(Math.max(hi / center, lo > 0 ? center / lo : 1, 1.5)), 100);
    lo = sig2(center / f);
    hi = sig2(center * f);
    logScale = true;
  } else if (hasLevel(m) && !ageChange()) {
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
    if (m === 'br' || m === 'gf') {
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
  const base = (v) => {
    const d = tf(v) - tc;
    if (d < 0) return coldI(1 - Math.min(d / (tl0 - tc), 1));
    return hotI(Math.min(d / (th - tc), 1));
  };
  // pop: the area's population; rates of small villages fade toward the neutral grey
  const fadable = isRate(m) && !!state.county; // village maps of rates can fade
  const fades = fadable && state.fade;
  const fn = (v, pop) => {
    if (v == null || Number.isNaN(v)) return null;
    const c = base(v);
    const k = fades ? fadeOf(pop) : 1;
    return k >= 1 ? c : interpolateLab(r.mid, c)(k);
  };
  fn.fades = fades;
  fn.fadable = fadable;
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
  if (m === 'gf' && (!state.county || base() === 'national')) return store.TLMETA.gfScales[state.county ? 'village' : 'town'][tl.mode];
  if (!state.county) return store.TLMETA.scales.town[tl.mode][tl.step][m];
  if (base() === 'national') return store.TLMETA.scales.village[tl.mode][tl.step][m];
  const key = [state.county, base(), base() === 'county' ? '' : [...shownTowns()].sort().join(','), tl.mode, tl.step, m].join('|');
  if (scaleCache[key]) return scaleCache[key];
  const sers = base() === 'county'
    ? Object.entries(tlCache[state.county])
    : shownVillages().map(([c]) => [c, seriesOf(c)]).filter(([, se]) => se);
  const frames = tl.mode === 'cum' ? [tlFrames().at(-1)] : tlFrames();
  const recs = [];
  for (const [fm, q] of frames) {
    for (const [c, se] of sers) {
      const r = tlRec(se, fm, tlBase(se, q));
      recs.push(m === 'gf' ? withGf(r, c, fm, tlBase(se, q)) : r);
    }
  }
  return (scaleCache[key] = localScale(recs, m));
}
