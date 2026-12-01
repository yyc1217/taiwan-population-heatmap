// After `vite build`: one static page per place, so search engines see every county and town.
//   dist/index.html                 national (rewritten)
//   dist/臺北市/index.html            county
//   dist/臺北市/大安區/index.html      town
//   dist/404.html                   unknown paths (the app falls back to the nearest known place)
//   dist/sitemap.xml
// (no robots.txt: crawlers only read it at the domain root, yyc1217.github.io/robots.txt, which this
// project site does not control; every page is linked from the national page anyway)
// Every page is the same app with its own title, description, canonical link, structured data and a
// written summary (src/summary.js), so it reads well before (and without) JavaScript.
import fs from 'node:fs';
import path from 'node:path';
import { SITE, pathOf } from '../src/places.js';
import { placeText } from '../src/summary.js';

const dist = path.resolve('dist');
const read = (p) => JSON.parse(fs.readFileSync(path.join(dist, p), 'utf8'));
const meta = read('data/meta.json');
const towns = read('data/towns.json');
const template = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const urlOf = (code) => SITE + encodeURI(pathOf(meta, towns, code));
const href = (code) => `/taiwan-population-heatmap/${pathOf(meta, towns, code)}`;
const today = new Date().toISOString().slice(0, 10);
const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const roc = (ym) => `${+ym.slice(0, -2) + 1911}-${ym.slice(-2)}`;

function structured(code, t) {
  const crumbs = {
    '@type': 'BreadcrumbList',
    itemListElement: t.crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: urlOf(c.code) })),
  };
  if (code) return [crumbs, { '@type': 'WebPage', name: t.title, description: t.description, url: urlOf(code), inLanguage: 'zh-Hant-TW', license: CC_BY }];
  return [
    {
      '@type': 'WebApplication', name: '台灣人口熱圖', url: SITE, description: t.description,
      applicationCategory: 'ReferenceApplication', operatingSystem: 'Web', inLanguage: 'zh-Hant-TW',
      isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'TWD' }, license: CC_BY,
    },
    {
      '@type': 'Dataset', name: '台灣各鄉鎮市區、村里戶籍人口變化', url: SITE, description: t.description,
      creator: { '@type': 'Person', name: 'yyc1217', url: 'https://github.com/yyc1217' },
      license: CC_BY, isAccessibleForFree: true,
      // processed from 內政部戶政司's open data, itself under the Open Government Data License 1.0
      isBasedOn: {
        '@type': 'Dataset', name: '戶籍人口統計開放資料', url: 'https://www.ris.gov.tw/rs-opendata/api/Main/docs/v1', license: 'https://data.gov.tw/license',
        creator: { '@type': 'GovernmentOrganization', name: '內政部戶政司', url: 'https://www.ris.gov.tw/' },
      },
      temporalCoverage: `2018-01/${roc(meta.end)}`, spatialCoverage: { '@type': 'Place', name: '臺灣' },
      variableMeasured: ['戶籍人口', '人口增加數', '社會增加（遷入 − 遷出）', '自然增加（出生 − 死亡）', '出生數', '出生率', '65 歲以上人口比例', '0–14 歲人口比例'],
      distribution: { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: 'https://github.com/yyc1217/taiwan-population-heatmap/tree/main/data/raw' },
    },
  ];
}

function page(code, { noindex = false } = {}) {
  const villages = code.length === 8 ? read(`data/village/${code.slice(0, 5)}.json`) : null;
  const t = placeText(meta, towns, villages, code, href);
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@graph': structured(code, t) }).replace(/</g, '\\u003c');
  const set = (html, re, value) => {
    if (!re.test(html)) throw new Error(`build_pages: ${re} not found in dist/index.html`);
    return html.replace(re, value);
  };
  let html = template;
  html = set(html, /<title>[\s\S]*?<\/title>/, `<title>${esc(t.title)}</title>`);
  html = set(html, /(<meta name="description" content=")[^"]*(")/, `$1${esc(t.description)}$2`);
  html = set(html, /(<meta property="og:title" content=")[^"]*(")/, `$1${esc(t.title)}$2`);
  html = set(html, /(<meta property="og:description" content=")[^"]*(")/, `$1${esc(t.description)}$2`);
  html = set(html, /(<meta property="og:url" content=")[^"]*(")/, `$1${esc(urlOf(code))}$2`);
  html = set(html, /(<link rel="canonical" href=")[^"]*(")/, `$1${esc(urlOf(code))}$2`);
  html = set(html, /<\/head>/, `${noindex ? '<meta name="robots" content="noindex" />\n' : ''}<script type="application/ld+json">${ld}</script>\n</head>`);
  html = set(html, /(<article class="summary" id="summary">)(<\/article>)/, `$1${t.html}$2`);
  return html;
}

const write = (rel, html) => {
  fs.mkdirSync(path.dirname(path.join(dist, rel)), { recursive: true });
  fs.writeFileSync(path.join(dist, rel), html);
};

const codes = ['', ...Object.keys(meta.counties), ...Object.keys(towns)];
for (const code of codes) write(`${pathOf(meta, towns, code)}index.html`, page(code));
write('404.html', page('', { noindex: true }));

write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${codes.map((c) => `  <url><loc>${urlOf(c)}</loc><lastmod>${today}</lastmod><changefreq>monthly</changefreq><priority>${c ? (c.length === 5 ? '0.8' : '0.6') : '1.0'}</priority></url>`).join('\n')}
</urlset>
`);
console.log(`build_pages: ${codes.length} pages, sitemap.xml, 404.html`);
