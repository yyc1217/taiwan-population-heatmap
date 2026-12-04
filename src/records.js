// Records and names of the areas on screen (period, playback or age structure).
import { ageRec, yearlyKind } from './constants.js';
import { ccOf, dataOf, metric, state, store, tl, townOf } from './state.js';
import { ageSeriesOf, curFrame, seriesOf, tlBase, tlRec, withGf } from './timeline.js';

export const recOf = (code) => {
  if (yearlyKind(state.kind)) {
    if (tl.on) {
      // playback (age structure, households): shares / households at the frame against the first available year (累計) or the year before (當期)
      const ser = ageSeriesOf(code);
      if (!ser) return null;
      const ks = store.TLMETA.ageMonths, [m, q] = curFrame();
      const i = ks.indexOf(m);
      const b = tl.mode === 'cum' ? ser.findIndex((x) => x && x[0] > 0) : ks.indexOf(q);
      return i < 0 || b < 0 || b >= i ? null : ageRec(ser[i], ser[b]);
    }
    const d = state.county ? dataOf(code) : store.TOWNS[code];
    if (!d) return null;
    return state.ageLatest ? ageRec(d.a) : ageRec(d.a, d.ah?.[state.period] ?? null);
  }
  if (tl.on) {
    const se = seriesOf(code);
    if (!se) return null;
    const [m, q] = curFrame();
    const rec = tlRec(se, m, tlBase(se, q));
    return metric() === 'gf' ? withGf(rec, code, m, tlBase(se, q)) : rec;
  }
  if (!state.county) return store.TOWNS[code]?.v[state.period] ?? null;
  return dataOf(code)?.v[state.period] ?? null;
};

export const nameOf = (code, f) => {
  if (!state.county) return store.TOWNS[code]?.n ?? f?.properties.name ?? code;
  const d = dataOf(code);
  return d ? `${d.n}` : (f?.properties.name ?? code);
};

export const townNameOf = (tcode) => store.TOWNS[tcode]?.n ?? '';

export function fullName(code, f) {
  if (!state.county) return nameOf(code, f);
  const d = dataOf(code);
  if (!d) return f?.properties.name ?? code;
  const tn = townNameOf(townOf(code));
  return `${ccOf(code) === state.county ? tn.slice(3) : tn} ${d.n}`; // other counties keep the county name
}
