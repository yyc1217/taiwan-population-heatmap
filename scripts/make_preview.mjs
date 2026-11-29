// Build a single-page preview (CSS + JS inlined, data/geo fetched relatively) from dist/.
// Usage: node scripts/make_preview.mjs <out.html>
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
// asset URLs carry the site's base path (/taiwan-population-heatmap/assets/…)
const file = (u) => path.join(dist, u.replace(/^\/taiwan-population-heatmap\//, ''));
const title = html.match(/<title>.*?<\/title>/s)[0];
const body = html.match(/<body>([\s\S]*)<\/body>/)[1];
const css = [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => fs.readFileSync(file(m[1]), 'utf8')).join('\n');
const js = [...html.matchAll(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)].map((m) => fs.readFileSync(file(m[1]), 'utf8')).join('\n');
const cleanBody = body.replace(/<script type="module"[^>]*><\/script>/g, '');
const out = `${title}\n<meta name="description" content="台灣各鄉鎮市區與村里的戶籍人口增長熱圖">\n<style>${css}</style>\n${cleanBody}\n<script type="module">${js.replace(/<\/script/g, '<\\/script')}</script>\n`;
fs.writeFileSync(process.argv[2], out);
console.log('wrote', process.argv[2], out.length, 'bytes');
