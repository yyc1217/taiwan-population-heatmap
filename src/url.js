// The shareable URL: reading and writing place, comparison layers and settings.
import { METRIC_OF } from './constants.js';
import { ccOf, period, state, store, tl } from './state.js';

// Shareable URL: #<place>+<layer>+<layer>?k=p&u=n&p=5y&b=national[&tl=cum.year.3]
// place = county (#68000) or town (#68000020) code, empty for the national map; a layer lists
// the towns added for comparison, joined by '.'.
export function settingsQuery() {
  const q = new URLSearchParams({ k: state.kind, u: state.unit, p: state.kind === 'a' && state.ageLatest ? 'latest' : period().id, b: state.base });
  if (tl.on) q.set('tl', `${tl.mode}.${tl.step}.${tl.frame}`);
  return q.toString();
}

export const hashOf = (primary = null, layers = []) => `#${[primary ?? '', ...layers.map((l) => l.join('.'))].join('+')}?${settingsQuery()}`;

// The hash holds only the place being viewed: #68000 (county) or #68000020 (town), followed by any
// towns added for comparison (#68000020+68000030); filters stay in page state.
export function writeHash() {
  const h = hashOf(state.town ?? state.county, state.layers);
  if (decodeURIComponent(location.hash) !== decodeURIComponent(h)) history.replaceState(null, '', h);
}

export function readHash() {
  const [place, query = ''] = decodeURIComponent(location.hash.replace(/^#/, '')).split('?');
  const [code, ...layers] = place.split('+');
  // settings: links without them (older links, plain #68000) open with the defaults
  const q = new URLSearchParams(query);
  state.kind = METRIC_OF[q.get('k')] ? q.get('k') : 'p';
  state.unit = ['n', 'r'].includes(q.get('u')) ? q.get('u') : 'n';
  state.ageLatest = !q.get('p') || q.get('p') === 'latest'; // 年齡結構: latest shares unless a period is given
  const pi = store.META.periods.findIndex((x) => x.id === (q.get('p') ?? '5y'));
  state.period = pi >= 0 ? pi : Math.max(0, store.META.periods.findIndex((x) => x.id === '5y'));
  state.base = ['national', 'county', 'town', 'compare'].includes(q.get('b')) ? q.get('b') : 'national';
  const t = (q.get('tl') ?? '').split('.');
  store.pendingTl = ['cum', 'step'].includes(t[0]) && ['year', 'month'].includes(t[1]) ? { mode: t[0], step: t[1], frame: Math.max(0, parseInt(t[2], 10) || 0) } : null;
  const cc = code.slice(0, 5);
  state.county = store.META.villageCounties.includes(cc) ? cc : null;
  state.town = state.county && code.length === 8 && store.TOWNS[code] ? code : null;
  const own = (t) => (state.town ? t === state.town : t.startsWith(state.county));
  const seen = new Set();
  const ok = (t) => t.length === 8 && store.TOWNS[t] && store.META.villageCounties.includes(ccOf(t)) && !own(t) && !seen.has(t) && seen.add(t);
  state.layers = state.county ? layers.map((l) => l.split('.').filter(ok)).filter((l) => l.length) : [];
  state.extra = state.layers.flat();
}
