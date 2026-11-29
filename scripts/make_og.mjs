// Make public/og.png, the 1200×630 preview shown when the site is shared (LINE, Facebook, X …):
// the national map (近 5 年人口增加數) next to the title.
//   npm run build && npx vite preview --port 4173 &   then   node scripts/make_og.mjs [base URL]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = process.argv[2] ?? 'http://localhost:4173/';
const meta = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'meta.json'), 'utf8'));

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
// 1. the national map, labels on, at a size that fills the right half
const page = await browser.newPage({ viewport: { width: 560, height: 900 }, deviceScaleFactor: 2 });
await page.goto(`${base}#?k=p&u=n&p=5y&b=national`, { waitUntil: 'networkidle' });
await page.addStyleTag({ content: '.map-tools,.cmp-layer{display:none!important}' });
const map = await page.locator('#map-wrap').screenshot();
const legend = await page.locator('#legend .scale').screenshot();

// 2. compose the card
const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await card.setContent(`<!doctype html><html lang="zh-Hant-TW"><head><meta charset="utf-8"><style>
  body { margin: 0; width: 1200px; height: 630px; display: flex; background: #f6f6f4;
         font-family: system-ui, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif; color: #191919; }
  .text { flex: 1; padding: 70px 40px 60px 70px; display: flex; flex-direction: column; gap: 22px; }
  h1 { font-size: 72px; margin: 0; letter-spacing: 2px; }
  p { font-size: 30px; line-height: 1.5; margin: 0; color: #3a3a3a; }
  .legend { width: 470px; margin-top: auto; }
  .src { font-size: 20px; color: #5c5c5c; }
  .map { width: 470px; height: 630px; background: #fff; display: grid; place-items: center; overflow: hidden; }
  .map img { height: 630px; }
</style></head><body>
  <div class="text">
    <h1>台灣人口熱圖</h1>
    <p>全國各鄉鎮市區與村里的<br>戶籍人口增減、遷入遷出、<br>自然增加與年齡結構</p>
    <img class="legend" src="data:image/png;base64,${legend.toString('base64')}">
    <div class="src">資料：內政部戶政司，更新至 ${meta.endLabel}</div>
  </div>
  <div class="map"><img src="data:image/png;base64,${map.toString('base64')}"></div>
</body></html>`);
await card.screenshot({ path: path.join(root, 'public', 'og.png') });
await browser.close();
console.log('wrote public/og.png');
