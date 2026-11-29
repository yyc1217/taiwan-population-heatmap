# 原始資料

本目錄是網站使用的戶籍人口原始資料，由 `scripts/fetch_ris.py` 從內政部戶政司開放資料 API 下載，每月由 GitHub Actions 自動更新。

## 來源

- **提供機關**：內政部戶政司
- **API 文件**：https://www.ris.gov.tw/rs-opendata/api/Main/docs/v1
- **授權**：[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)，使用時請註明出處「內政部戶政司」。

| 目錄 | 資料集 | API |
|---|---|---|
| `ODRP013/` | 現住人口數按性別及原住民身分分（新增區域代碼），各村里每月 | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP013/{民國年月}` |
| `ODRP011/` | 遷入遷出統計表（新增區域代碼），各村里每月 | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP011/{民國年月}` |
| `ODRP014/` | 村里戶數、單一年齡人口（新增區域代碼），各村里；每次更新只下載最新月份（舊月份保留） | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP014/{民國年月}` |

資料自民國 107 年 1 月起提供。

## 格式

- 每個月一個檔案：`<資料集>/<民國年月>.csv.gz`，例如 `ODRP013/11510.csv.gz` 是民國 115 年 10 月。
- 內容是 API 回傳的全部欄位與全國所有村里，分頁已合併，數值沒有任何修改，只從 JSON 轉成 CSV（UTF-8），再以 gzip 壓縮。
- 欄位名稱沿用 API 原樣。注意少數月份（如 `ODRP011/11308`）API 用的是中文欄位名稱，欄位順序與英文版相同。
- `manifest.json` 記錄每個檔案的來源網址、筆數與下載時間（UTC）。

讀取範例：

```sh
zcat ODRP013/11510.csv.gz | head
```

```python
import pandas as pd
df = pd.read_csv("ODRP013/11510.csv.gz", dtype={"district_code": str})
```

## 主要欄位

| 欄位 | 說明 |
|---|---|
| `district_code` | 村里代碼（11 碼，前 5 碼縣市、前 8 碼鄉鎮市區） |
| `site_id` / `village` | 鄉鎮市區名稱 / 村里名稱 |
| `people_total` | 現住人口數（ODRP013） |
| `in_total_*` / `out_total_*` | 遷入 / 遷出人數合計（國外、跨縣市、跨鄉鎮市區、初設或廢止戶籍等），`_m` 男、`_f` 女（ODRP011） |
| `in_migrants_*` / `out_migrants_*` | 住址變更（同鄉鎮市區內跨村里）遷入 / 遷出 |
| `vlg_chg_add_*` / `vlg_chg_dec_*` | 行政區域（村里界線）調整增加 / 減少 |
