// The shareable URL: the place is the path, comparison layers and settings are the query.
//   /taiwan-population-heatmap/臺北市/大安區/?c=63000020_63000050.63000060&k=b&u=r&p=1y&b=town&tl=cum.year.3
// c lists the towns added for comparison, layers joined by '_', towns in a layer by '.'. Settings
// equal to the defaults are left out, so a plain place link is just its path.
// In the single-file preview (not served under the site's path) the same goes after '#/'.
import { METRIC_OF, hasLevel, yearlyKind } from './constants.js';
import { codeOfPath, pathOf } from './places.js';
import { PATH_MODE, ccOf, period, state, store, tl } from './state.js';

const BASE = import.meta.env.BASE_URL;

export function settingsQuery(layers = []) {
  const q = new URLSearchParams();
  if (layers.length) q.set('c', layers.map((l) => l.join('.')).join('_'));
  if (state.kind !== 'p') q.set('k', state.kind);
  if (state.unit !== 'n') q.set('u', state.unit);
  const p = yearlyKind(state.kind) && state.ageLatest ? 'latest' : period().id;
  if (p !== '5y') q.set('p', p);
  if (state.base !== 'national') q.set('b', state.base);
  if (state.fade) q.set('f', '1');
  if (tl.on) q.set('tl', `${tl.mode}.${tl.step}.${tl.frame}`);
  return q.toString();
}

// the link to a place (with the current settings unless bare)
export function urlOf(primary = null, layers = [], bare = false) {
  const path = pathOf(store.META, store.TOWNS, primary);
  const q = bare ? '' : settingsQuery(layers);
  return (PATH_MODE ? BASE : '#/') + path + (q ? `?${q}` : '');
}

const here = () => (PATH_MODE ? decodeURIComponent(location.pathname + location.search) : decodeURIComponent(location.hash || '#/'));

export function writeUrl() {
  const u = urlOf(state.town ?? state.county, state.layers);
  if (here() !== decodeURIComponent(u)) history.replaceState(null, '', u);
}

// set by app.js: show the place in the URL
export const nav = { go: null };
export function navigate(url) {
  if (here() !== decodeURIComponent(url)) history.pushState(null, '', url);
  nav.go?.();
}

export function readUrl() {
  let path, query;
  if (PATH_MODE) {
    path = decodeURIComponent(location.pathname.slice(BASE.length));
    query = location.search;
  } else {
    [path, query = ''] = decodeURIComponent(location.hash.replace(/^#\/?/, '')).split('?');
  }
  const code = codeOfPath(store.META, store.TOWNS, path);
  const q = new URLSearchParams(query);
  state.kind = METRIC_OF[q.get('k')] ? q.get('k') : 'p';
  const u = q.get('u');
  state.unit = ['n', 'r'].includes(u) || (['w', 'd', 'i', 'm'].includes(u) && state.kind === 'a') || (u === 'p' && state.kind === 'h') || (u === 'f' && state.kind === 'b') ? u : 'n';
  state.ageLatest = q.get('p') === 'latest' && hasLevel(METRIC_OF[state.kind][state.unit]); // yearly themes: the change unless p=latest
  const pi = store.META.periods.findIndex((x) => x.id === (q.get('p') ?? '5y'));
  state.period = pi >= 0 ? pi : Math.max(0, store.META.periods.findIndex((x) => x.id === '5y'));
  state.base = ['national', 'county', 'town', 'compare'].includes(q.get('b')) ? q.get('b') : 'national';
  state.fade = q.get('f') === '1';
  const t = (q.get('tl') ?? '').split('.');
  store.pendingTl = ['cum', 'step'].includes(t[0]) && ['year', 'month'].includes(t[1]) ? { mode: t[0], step: t[1], frame: Math.max(0, parseInt(t[2], 10) || 0) } : null;
  const cc = code.slice(0, 5);
  state.county = store.META.villageCounties.includes(cc) ? cc : null;
  state.town = state.county && code.length === 8 && store.TOWNS[code] ? code : null;
  const own = (x) => (state.town ? x === state.town : x.startsWith(state.county));
  const seen = new Set();
  const ok = (x) => x.length === 8 && store.TOWNS[x] && store.META.villageCounties.includes(ccOf(x)) && !own(x) && !seen.has(x) && seen.add(x);
  const layers = (q.get('c') ?? '').split('_').filter(Boolean);
  state.layers = state.county ? layers.map((l) => l.split('.').filter(ok)).filter((l) => l.length) : [];
  state.extra = state.layers.flat();
}
