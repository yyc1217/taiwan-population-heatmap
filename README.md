# 台灣人口熱圖

以鄉鎮市區與村里為單位，用顏色呈現台灣戶籍人口的增減：越藍代表減少越多（冷），越紅代表增加越多（熱）。純靜態網站，支援手機操作。

- **全國圖**：368 個鄉鎮市區，點任一鄉鎮進入該縣市。
- **縣市圖**：點進縣市後以「里」為單位呈現，可切換色階的基準是「全國」（預設，各縣市上下限相同、可直接比較）還是「該縣市」。全部 22 個縣市都已開放。
- **鄉鎮市區圖**：在縣市圖點任一里，直接進入該鄉鎮市區的各里地圖；在這一層點里才會顯示該里的資訊。色階基準可另外選「鄉鎮基準」。
- **指標**：人口增加數（預設）、人口增長率、社會增加數、社會增加率（遷入−遷出），以「人口／社會」和「人數／比率」兩個切換鈕組合。
- **期間**：近 1 年、近 3 年、近 5 年（預設）、107 年 1 月起。
- **播放歷年變化**：以年或月為單位播放「累計」（自 107 年 1 月起）或「當期」（每年／每月）的變化，整段播放使用固定色階；點選區域會顯示每月人口走勢圖。

## 指標定義

| 指標 | 公式 |
|---|---|
| 人口增加數 | 期末人口 − 期初人口 − 村里界線調整 |
| 人口增長率 | 人口增加數 ÷ 期初人口 |
| 社會增加數 | Σ(遷入 − 遷出)，遷入遷出包含跨縣市、跨區與同區內的跨里遷移 |
| 社會增加率 | 社會增加數 ÷ 期初人口 |

扣除村里界線調整，是為了不讓里的合併或分割看起來像人口暴增或暴跌。色階上下限取該基準中各區域（人口 ≥ 200）的第 5 與第 95 百分位數，再往外取整數（如 352 → 400、12.5% → 15%），0 固定在中間的灰色。

戶政資料滿足這個恆等式（已用桃園市各里逐月驗證）：

```
Δ人口 = 出生 − 死亡 + (遷入 − 遷出) + (區內遷入 − 區內遷出) + (村里調整增 − 減)
```

## 資料來源

- 人口：內政部戶政司 [戶籍人口統計開放資料 API](https://www.ris.gov.tw/rs-opendata/api/Main/docs/v1)，自民國 107 年 1 月起每月提供
  - `ODRP013` 各村里現住人口數（新增區域代碼）
  - `ODRP011` 各村里遷入遷出統計（新增區域代碼）
  - 原始資料完整存放在 [`data/raw/`](data/raw/)，格式與欄位說明見 [`data/raw/README.md`](data/raw/README.md)
- 界圖：內政部國土測繪中心 村里界圖、鄉鎮市區界線，經 [pdmaptw](https://github.com/plotdb/pdmaptw) 簡化
- 以上資料依[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)使用

## 每月自動更新

`.github/workflows/update-data.yml` 每兩個月更新一次：在單數月（1、3、5、7、9、11 月）的 8、18、28 日台灣時間 11:23 執行，每次會補齊上次之後公布的所有月份：

1. `scripts/fetch_ris.py --update` 下載最新已存月份之後的新資料，直到 API 回覆「查無資料」為止
2. `scripts/build_data.py` 重算網站資料，期末月份自動改為最新月份；`scripts/build_timeline.py` 重算播放用的每月時間序列（`public/data/timeline/`）
3. 有新資料就 commit 到 `main`，並部署到 GitHub Pages；沒有新資料就結束，不會 commit

也可以在 Actions 頁面手動執行「Update population data」。

## 開發

```sh
npm install

# 1. 下載戶政資料到 data/raw/（已在版控中，通常只需抓新月份）
python3 scripts/fetch_ris.py --update
#    或指定資料集與月份：python3 scripts/fetch_ris.py ODRP011 11401-11412

# 2. 產生網站用的資料與圖資（public/data、public/geo）
npm run build:data
npm run build:geo

# 3. 本機預覽／建置
npm run dev
npm run build
```

預設會產生所有縣市的村里圖。若只想產生部分縣市，可修改 `scripts/build_data.py` 與 `scripts/build_geo.mjs` 裡的 `COUNTIES`。

## 部署

推送到 `main` 後，`.github/workflows/pages.yml` 會建置並部署到 GitHub Pages。第一次使用時，要先到 repo 的 Settings → Pages 把 Source 設為「GitHub Actions」。
