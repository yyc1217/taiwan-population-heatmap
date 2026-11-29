// Records and names of the areas on screen (period, playback or age structure).
import { ageRec } from './constants.js';
import { ccOf, dataOf, state, store, tl, townOf } from './state.js';
import { curFrame, seriesOf, tlBase, tlRec } from './timeline.js';

export const recOf = (code) => {
  if (state.kind === 'a') return ageRec(state.county ? dataOf(code)?.a : store.TOWNS[code]?.a);
  if (tl.on) {
    const se = seriesOf(code);
    if (!se) return null;
    const [m, q] = curFrame();
    return tlRec(se, m, tlBase(se, q));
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
