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
| `ODRP012/` | 動態資料統計表（新增區域代碼），各村里每月出生、死亡：107 年 2 月–109 年 8 月 | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP012/{民國年月}` |
| `ODRP060/` | 各村（里）人口統計月報表（含同婚），各村里每月出生、死亡：109 年 9 月起（ODRP012 之後的月份） | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP060/{民國年月}` |
| `ODRP014/` | 村里戶數、單一年齡人口（新增區域代碼）：最新月份、各期間起點（1／3／5 年前、107 年 1 月）與每年 12 月 | `https://www.ris.gov.tw/rs-opendata/api/v1/datastore/ODRP014/{民國年月}` |

資料自民國 107 年 1 月起提供。

出生與死亡：戶政司的 API 在 111 年 3 月兩個資料集都沒有資料（`manifest.json` 的 `_missing` 有記錄），網站以前後月份的平均估算這個月。`ODRP060/11308` 的欄位名稱是中文。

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
| `birth_total` / `death_m` `death_f` / `death_total` | 出生數 / 死亡數（ODRP012 / ODRP060） |
| `in_total_*` / `out_total_*` | 遷入 / 遷出人數合計（國外、跨縣市、跨鄉鎮市區、初設或廢止戶籍等），`_m` 男、`_f` 女（ODRP011） |
| `in_migrants_*` / `out_migrants_*` | 住址變更（同鄉鎮市區內跨村里）遷入 / 遷出 |
| `vlg_chg_add_*` / `vlg_chg_dec_*` | 行政區域（村里界線）調整增加 / 減少 |
