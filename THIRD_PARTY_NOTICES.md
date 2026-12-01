# 第三方授權聲明 Third-party notices

網站打包並發布了以下套件與資料。它們各自的授權條款全文在每個套件的原始碼中（安裝後位於 `node_modules/<套件>/LICENSE`），也可以從下列連結取得。

The website bundles and publishes the packages and data below. The full text of each license
ships with each package (`node_modules/<package>/LICENSE` after `npm install`) and is available
at the links below.

## 程式套件 Packages

| 套件 Package | 版本 | 授權 License | 原始碼 Source |
|---|---|---|---|
| d3-array, d3-color, d3-dispatch, d3-drag, d3-format, d3-geo, d3-interpolate, d3-scale, d3-selection, d3-time, d3-time-format, d3-timer, d3-transition, d3-zoom, internmap | 見 `package-lock.json` | ISC, Copyright Mike Bostock | https://github.com/d3 |
| d3-ease | 3.0.2 | BSD-3-Clause, Copyright Mike Bostock | https://github.com/d3/d3-ease |
| topojson-client | 3.1.0 | ISC, Copyright Mike Bostock | https://github.com/topojson/topojson-client |
| gifenc（製作 GIF） | 1.0.3 | MIT, Copyright Matt DesLauriers | https://github.com/mattdesl/gifenc |
| mediabunny（製作 MP4） | 1.66.5 | **MPL-2.0**, Copyright Vanilagy | https://github.com/Vanilagy/mediabunny |

mediabunny 採 Mozilla Public License 2.0（https://mozilla.org/MPL/2.0/）。本網站未修改其原始碼，只在使用者下載 MP4 時載入；其原始碼可從上方連結或 npm 取得。MPL-2.0 只適用於 mediabunny 本身的檔案，不影響本專案程式碼的 MIT 授權。

mediabunny is licensed under the Mozilla Public License 2.0 (https://mozilla.org/MPL/2.0/). This
site uses it unmodified, loaded only when an MP4 is made; its source is available at the link
above and on npm. The MPL applies to mediabunny's own files only.

建置與測試用的工具（Vite、Playwright 等）不會發布到網站上，不列於此。
Build and test tools (Vite, Playwright, …) are not published with the site and are not listed.

## 資料 Data

| 資料 | 提供者 | 授權 |
|---|---|---|
| 戶籍人口統計（ODRP011、ODRP012、ODRP013、ODRP014、ODRP060） | 內政部戶政司 | 政府資料開放授權條款第 1 版 https://data.gov.tw/license |
| 村里界、鄉鎮市區界、縣市界 | 內政部國土測繪中心，經 pdmaptw（MIT，https://github.com/plotdb/pdmaptw）簡化 | 政府資料開放授權條款第 1 版 |
