# 台灣人口熱圖

以鄉鎮市區與村里為單位，用顏色呈現台灣戶籍人口的增減：越藍代表減少越多（冷），越紅代表增加越多（熱）。純靜態網站，支援手機操作。

- **全國圖**：368 個鄉鎮市區。
- **縣市圖**：點進縣市後以「里」為單位呈現，可切換色階的基準是「全國」還是「該縣市」。目前開放桃園市。
- **指標**：人口增長率、社會增加率（遷入−遷出）。
- **期間**：近 1 年、近 3 年、近 5 年、107 年 1 月起。

## 指標定義

| 指標 | 公式 |
|---|---|
| 人口增長率 | (期末人口 − 期初人口 − 村里界線調整) ÷ 期初人口 |
| 社會增加率 | Σ(遷入 − 遷出) ÷ 期初人口，遷入遷出包含跨縣市、跨區與同區內的跨里遷移 |

扣除村里界線調整，是為了不讓里的合併或分割看起來像人口暴增或暴跌。色階上下限取該基準中各區域（人口 ≥ 200）的第 5 與第 95 百分位數，0 固定在中間的灰色。

戶政資料滿足這個恆等式（已用桃園市各里逐月驗證）：

```
Δ人口 = 出生 − 死亡 + (遷入 − 遷出) + (區內遷入 − 區內遷出) + (村里調整增 − 減)
```

## 資料來源

- 人口：[內政部戶政司 開放資料 API](https://www.ris.gov.tw/rs-opendata/api/Main/docs/v1)
  - `ODRP013` 各村里現住人口數（新增區域代碼），每月
  - `ODRP011` 各村里遷入遷出統計（新增區域代碼），每月
  - 自民國 107 年 1 月起提供
- 界圖：內政部國土測繪中心 村里界圖、鄉鎮市區界線，經 [pdmaptw](https://github.com/plotdb/pdmaptw) 簡化。依[政府資料開放授權條款](https://data.gov.tw/license)使用。

## 開發

```sh
npm install

# 1. 下載戶政資料（存到 data/raw/，不進版控）
python3 scripts/fetch_ris.py ODRP013 10701 11010 11210 11410 11510   # 各期期初與期末人口
python3 scripts/fetch_ris.py ODRP011 10702-11510                     # 每月遷入遷出

# 2. 產生網站用的資料與圖資（public/data、public/geo）
npm run build:data
npm run build:geo

# 3. 本機預覽／建置
npm run dev
npm run build
```

要開放其他縣市的村里圖，把縣市代碼加到 `scripts/build_data.py` 的 `COUNTIES`，以及把縣市名稱加到 `scripts/build_geo.mjs` 的 `COUNTIES`，再重跑步驟 2。

## 部署

推送到 `main` 後，`.github/workflows/pages.yml` 會建置並部署到 GitHub Pages。第一次使用時，要先到 repo 的 Settings → Pages 把 Source 設為「GitHub Actions」。
