// Extract boundary topologies from the pdmaptw package into public/geo/.
//   towns.json           — national towns (objects.pdmaptw) + counties (objects.county)
//   village-<code>.json  — one county's villages (objects.pdmaptw) + towns merged from them (objects.town)
// Source: 內政部國土測繪中心 村里界圖 / 鄉鎮市區界線 (via pdmaptw, see meta.source).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pd = path.join(root, 'node_modules', 'pdmaptw');
const out = path.join(root, 'public', 'geo');
fs.mkdirSync(out, { recursive: true });

// Every county that pdmaptw ships a village file for.
const COUNTIES = fs.readdirSync(path.join(pd, 'county')).filter((f) => f.endsWith('.village.map.js')).map((f) => f.replace('.village.map.js', ''));

function readMapJs(file) {
  // map files are `(function(d){pdmaptw.register(type,d);})({topo:<JSON>,meta:<JSON>});`
  // parse the payload as data (quote the two bare keys) instead of executing it
  const src = fs.readFileSync(file, 'utf8');
  const payload = src.slice(src.indexOf('})(') + 3, src.lastIndexOf(');'));
  const json = payload.replace(/^\{topo:/, '{"topo":').replace('}},meta:', '}},"meta":');
  return JSON.parse(json);
}

function slim({ topo, meta }) {
  // replace name indices with composed names so the frontend needs nothing from pdmaptw
  for (const obj of Object.values(topo.objects)) {
    for (const g of obj.geometries) {
      const p = g.properties;
      g.properties = { code: p.code, name: [p.c, p.t, p.v].filter((i) => i != null).map((i) => meta.name[i]).join('') };
    }
  }
  return { topo, source: meta.source };
}

const towns = slim({ topo: JSON.parse(fs.readFileSync(path.join(pd, 'town.topo.json'))), meta: JSON.parse(fs.readFileSync(path.join(pd, 'town.meta.json'))) });
fs.writeFileSync(path.join(out, 'towns.json'), JSON.stringify(towns));
console.log('towns.json', towns.topo.objects.pdmaptw.geometries.length, 'towns', towns.source);

for (const name of COUNTIES) {
  const d = slim(readMapJs(path.join(pd, 'county', `${name}.village.map.js`)));
  const code = d.topo.objects.pdmaptw.geometries[0].properties.code.slice(0, 5);
  fs.writeFileSync(path.join(out, `village-${code}.json`), JSON.stringify(d));
  console.log(`village-${code}.json`, d.topo.objects.pdmaptw.geometries.length, 'villages', d.source);
}
