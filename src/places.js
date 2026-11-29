// Places and their paths: '' (national), '臺北市/' (county), '臺北市/大安區/' (town).
// Pure functions of meta.json / towns.json, shared by the app and scripts/build_pages.mjs.

export const SITE = 'https://yyc1217.github.io/taiwan-population-heatmap/';

// town names carry their county's name in front (臺北市大安區); every county name is 3 characters
export const townShort = (towns, code) => (towns[code]?.n ?? '').slice(3);

export function pathOf(meta, towns, code) {
  if (!code) return '';
  const cc = code.slice(0, 5);
  const county = meta.counties[cc]?.name;
  if (!county) return '';
  return code.length === 8 && towns[code] ? `${county}/${townShort(towns, code)}/` : `${county}/`;
}

// '臺北市/大安區/' -> '63000030' (unknown names fall back to the nearest known level, then to '')
export function codeOfPath(meta, towns, path) {
  const [county, town] = path.split('/').filter(Boolean);
  if (!county) return '';
  const cc = Object.keys(meta.counties).find((c) => meta.counties[c].name === county);
  if (!cc) return '';
  if (!town) return cc;
  return Object.keys(towns).find((t) => t.startsWith(cc) && townShort(towns, t) === town) ?? cc;
}
