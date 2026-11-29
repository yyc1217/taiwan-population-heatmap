// Colour scales: limits for the current metric / baseline, and the diverging colour function.
import { interpolateLab, piecewise } from 'd3-interpolate';
import { RAMPS, isAge, val } from './constants.js';
import { base, cache, metric, niceCeil, pct, period, scaleCache, shownTowns, shownVillages, state, store, tl, tlCache } from './state.js';
import { seriesOf, tlBase, tlFrames, tlRec } from './timeline.js';

export function currentScale() {
  if (isAge(metric())) return ageScale();
  if (tl.on) return tlScale();
  const pid = period().id;
  if (!state.county) return store.META.scales.town[pid][metric()];
  if (base() === 'town' || base() === 'compare') {
    const m = metric();
    const vals = shownVillages()
      .filter(([, d]) => d.v[state.period] && d.v[state.period][0] >= 200)
      .map(([, d]) => val(d.v[state.period], m))
      .sort((a, b) => a - b);
    return { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
  }
  const key = base() === 'national' ? 'national' : state.county;
  return store.META.scales.village[key][pid][metric()];
}

// age shares: national scales are precomputed, county / town / compared areas computed here
export function ageScale() {
  const m = metric();
  if (!state.county) return store.META.age.scales.town[m];
  if (base() === 'national') return store.META.age.scales.village[m];
  const list = base() === 'county' ? Object.values(cache[state.county].data) : shownVillages().map(([, d]) => d);
  const vals = list.filter((d) => d.a && d.a[0] >= 200).map((d) => (m === 'o' ? d.a[1] : d.a[2]) / d.a[0]).sort((a, b) => a - b);
  return { lo: pct(vals, 0.05), hi: pct(vals, 0.95) };
}

export function colorFn() {
  const r = RAMPS;
  const coldI = piecewise(interpolateLab, [...r.cold, r.mid]);
  const hotI = piecewise(interpolateLab, [r.mid, ...r.hot]);
  let { lo, hi } = currentScale();
  const m = metric();
  let center = 0;
  if (isAge(m)) {
    // shares diverge from the national share; limits rounded out to whole percent
    center = store.META.age.avg[m];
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
  const vals = [];
  for (const [fm, q] of frames) for (const se of sers) {
    const r = tlRec(se, fm, tlBase(se, q));
    if (r && r[0] >= 200) vals.push(val(r, m));
  }
  vals.sort((a, b) => a - b);
  return (scaleCache[key] = { lo: pct(vals, 0.05), hi: pct(vals, 0.95) });
}
