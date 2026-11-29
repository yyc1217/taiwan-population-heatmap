#!/usr/bin/env python3
"""Download village-level household registration stats from the MOI RIS open API.

Each month is stored as data/raw/<dataset>/<yyymm>.csv.gz: every field the API returns,
unchanged, one row per village (all of Taiwan, all pages merged). data/raw/manifest.json
records the source URL and download time of each file.

  ODRP013  各村里現住人口數（新增區域代碼）   people_total per village
  ODRP011  各村里遷入遷出統計（新增區域代碼） in/out migration per village
  ODRP014  村里戶數、單一年齡人口（新增區域代碼） single-year ages per village (latest month only)

Usage:
  fetch_ris.py <dataset> <yyymm> [<yyymm> ...]   specific months
  fetch_ris.py <dataset> <from>-<to>             a range of months
  fetch_ris.py --update                          every month after the latest stored one,
                                                 for ODRP013/ODRP011, until the API has no more;
                                                 plus ODRP014 for the latest ODRP013 month
"""
import csv, gzip, io, json, os, sys, time, urllib.request
from datetime import datetime, timezone

BASE = "https://www.ris.gov.tw/rs-opendata/api/v1/datastore"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "raw")
MANIFEST = os.path.join(ROOT, "manifest.json")
DATASETS = {
    "ODRP013": "現住人口數按性別及原住民身分分（新增區域代碼）",
    "ODRP011": "遷入遷出統計表（新增區域代碼）",
}
FIRST = "10701"  # first month the coded village datasets exist


def ym_add(ym, k):
    y, m = int(ym[:-2]), int(ym[-2:]) - 1 + k
    return f"{y + m // 12:03d}{m % 12 + 1:02d}"


def months(spec):
    if "-" not in spec:
        return [spec]
    a, b = spec.split("-")
    out, m = [], a
    while m <= b:
        out.append(m)
        m = ym_add(m, 1)
    return out


def path_of(ds, ym):
    return os.path.join(ROOT, ds, f"{ym}.csv.gz")


def get(url):
    for i in range(5):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001 - retry on any network/parse error
            print("  retry", i, e, file=sys.stderr)
            time.sleep(5 * (i + 1))
    raise RuntimeError(f"failed: {url}")


def load_manifest():
    if os.path.exists(MANIFEST):
        with open(MANIFEST, encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_manifest(man):
    with open(MANIFEST, "w", encoding="utf-8") as f:
        json.dump(man, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")


def write_csv_gz(path, rows):
    fields = list(rows[0].keys())
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=fields, lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    # mtime=0 so re-compressing identical data gives identical bytes (clean git diffs)
    with open(path, "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0) as gz:
        gz.write(buf.getvalue().encode("utf-8"))


def fetch(ds, ym, man):
    """Download one month. Returns True if stored (or already present), False if the API has no data."""
    path = path_of(ds, ym)
    if os.path.exists(path):
        return True
    rows, page, total = [], 1, 1
    while page <= total:
        url = f"{BASE}/{ds}/{ym}?page={page}"
        d = get(url)
        if d.get("responseCode") != "OD-0101-S":
            print(f"{ds} {ym}: {d.get('responseMessage')}")
            return False
        total = int(d["totalPage"])
        rows += d["responseData"]
        page += 1
    write_csv_gz(path, rows)
    man.setdefault(ds, {})[ym] = {
        "url": f"{BASE}/{ds}/{ym}",
        "rows": len(rows),
        "fetched": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    save_manifest(man)
    print(f"{ds} {ym}: {len(rows)} rows")
    return True


def latest(ds):
    d = os.path.join(ROOT, ds)
    got = [f[:5] for f in os.listdir(d) if f.endswith(".csv.gz")] if os.path.isdir(d) else []
    return max(got) if got else None


def update(man):
    now = datetime.now(timezone.utc)
    this_month = f"{now.year - 1911:03d}{now.month:02d}"
    added = 0
    for ds in DATASETS:
        m = ym_add(latest(ds), 1) if latest(ds) else FIRST
        while m <= this_month and fetch(ds, m, man):
            added += 1
            m = ym_add(m, 1)
    # age structure: only the latest month is shown, so fetch just that one (about 1.3 MB)
    last = latest("ODRP013")
    if last and not os.path.exists(path_of("ODRP014", last)) and fetch("ODRP014", last, man):
        added += 1
    print("new files:", added)


if __name__ == "__main__":
    man = load_manifest()
    if sys.argv[1:] == ["--update"]:
        update(man)
    else:
        ds = sys.argv[1]
        for spec in sys.argv[2:]:
            for ym in months(spec):
                fetch(ds, ym, man)
