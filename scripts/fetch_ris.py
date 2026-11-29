#!/usr/bin/env python3
"""Download village-level household registration stats from the MOI RIS open API.

Caches raw JSON under data/raw/<dataset>/<yyymm>.json (all of Taiwan, all pages merged).
  ODRP013: population by village (people_total) — used at period endpoints
  ODRP011: in/out migration by village (monthly) — summed over the period
  ODRP012: births/deaths by village (monthly)

Usage: fetch_ris.py <dataset> <yyymm> [<yyymm> ...]   or   fetch_ris.py <dataset> <from>-<to>
"""
import json, os, sys, time, urllib.request

BASE = "https://www.ris.gov.tw/rs-opendata/api/v1/datastore"
ROOT = os.path.join(os.path.dirname(__file__), "..", "data", "raw")


def months(spec):
    if "-" not in spec:
        return [spec]
    a, b = spec.split("-")
    y, m = int(a[:-2]), int(a[-2:])
    out = []
    while (y, m) <= (int(b[:-2]), int(b[-2:])):
        out.append(f"{y:03d}{m:02d}")
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return out


def get(url):
    for i in range(5):
        try:
            with urllib.request.urlopen(url, timeout=90) as r:
                return json.load(r)
        except Exception as e:  # noqa
            print("  retry", i, e, file=sys.stderr)
            time.sleep(3 * (i + 1))
    raise RuntimeError(url)


def fetch(ds, ym):
    path = os.path.join(ROOT, ds, f"{ym}.json")
    if os.path.exists(path):
        return
    rows, page, total = [], 1, 1
    while page <= total:
        d = get(f"{BASE}/{ds}/{ym}?page={page}")
        if d.get("responseCode") != "OD-0101-S":
            print(f"{ds} {ym}: {d.get('responseMessage')}")
            return
        total = int(d["totalPage"])
        rows += d["responseData"]
        page += 1
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(rows, f, ensure_ascii=False)
    print(f"{ds} {ym}: {len(rows)} rows")


if __name__ == "__main__":
    ds = sys.argv[1]
    for spec in sys.argv[2:]:
        for ym in months(spec):
            fetch(ds, ym)
