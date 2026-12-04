#!/usr/bin/env python3
"""Turn the raw RIS data (data/raw/<dataset>/<yyymm>.csv.gz) into compact files for the site (public/data).

Per village and period (start month s -> end month e):
  pop_s, pop_e        戶籍人口 at s and e                         (ODRP013)
  social              Σ_{s<m<=e} 遷入 − 遷出 (跨區 + 區內)          (ODRP011)
  adj                 Σ 村里調整 增 − 減 (boundary changes)        (ODRP011)
  natural             (pop_e − pop_s) − social − adj  = 出生 − 死亡 (+ 少量其他登記)
  growth  = (pop_e − pop_s − adj) / pop_s   人口增長率, net of boundary changes
  srate   = social / pop_s                  社會增加率

Identity checked on 桃園市 114/09->114/10: Δpop = births − deaths + (in_total − out_total)
+ (in_migrants − out_migrants) + (vlg_chg_add − vlg_chg_dec) holds for every village.
"""
import csv, gzip, json, os, sys
from collections import defaultdict

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
RAW = os.path.join(ROOT, "data", "raw")
OUT = os.path.join(ROOT, "public", "data")
FIRST = "10701"  # first month the coded village datasets exist
COUNTIES = None  # counties with a village-level map; None = every county in the data
MIN_POP = 200  # villages smaller than this are left out of the colour-scale percentiles
AGE_KEYS = ("o", "y", "w", "d", "hp", "ai", "ma")  # 65+, 0-14, 15-64 shares; dependency ratio; people per household
HH_KEYS = ("hn", "hg", "hp")
GF_MIN_WOMEN = 100  # below this many women aged 15-49, the general fertility rate is left out


def median_age(ages):
    """median age from people by age 0..100+, interpolated within the year of age (0.1 year)."""
    total = sum(ages)
    if not total:
        return None
    half, run = total / 2, 0
    for a, n in enumerate(ages):
        if n and run + n >= half:
            return round(a + (half - run) / n, 1)
        run += n
    return 100.0  # household change: count, rate; change in people per household
# Towns served by two household registration offices are split in the RIS data; merge them
# back into the official town code used by the boundary maps.
TOWN_ALIAS = {"64000051": "64000050", "64000052": "64000050", "64000121": "64000120", "64000122": "64000120"}
ZH_KEYS = {
    "統計年月": "statistic_yyymm", "區域別代碼": "district_code", "區域別": "site_id", "村里名稱": "village",
    "人口數_合計": "people_total", "人口數": "people_total", "總計": "people_total",
    "出生數": "birth_total", "死亡數": "death_total",
    "遷入人數_合計_男": "in_total_m", "遷入人數_合計_女": "in_total_f",
    "遷出人數_合計_男": "out_total_m", "遷出人數_合計_女": "out_total_f",
    "住址變更人數_入_男": "in_migrants_m", "住址變更人數_入_女": "in_migrants_f",
    "住址變更人數_出_男": "out_migrants_m", "住址變更人數_出_女": "out_migrants_f",
    "行政區域調整人數_增_男": "vlg_chg_add_m", "行政區域調整人數_增_女": "vlg_chg_add_f",
    "行政區域調整人數_減_男": "vlg_chg_dec_m", "行政區域調整人數_減_女": "vlg_chg_dec_f",
}
TOWN_NAME = {"64000050": "高雄市三民區", "64000120": "高雄市鳳山區"}


def ym_add(ym, k):
    y, m = int(ym[:-2]), int(ym[-2:]) - 1 + k
    return f"{y + m // 12:03d}{m % 12 + 1:02d}"


def months_between(s, e):  # (s, e]
    out, m = [], ym_add(s, 1)
    while m <= e:
        out.append(m)
        m = ym_add(m, 1)
    return out


def load(ds, ym):
    p = os.path.join(RAW, ds, f"{ym}.csv.gz")
    if not os.path.exists(p):
        sys.exit(f"missing {p} — run: python3 scripts/fetch_ris.py {ds} {ym}")
    with gzip.open(p, "rt", encoding="utf-8", newline="") as f:
        rows = list(csv.DictReader(f))
    if rows and "district_code" not in rows[0]:  # some months are published with Chinese field names
        rows = [{ZH_KEYS.get(k, k): v for k, v in r.items()} for r in rows]
    return rows


BIRTH_SOURCES = ("ODRP012", "ODRP060")  # 107/01–109/08, then 109/09 onwards


def load_births(ym):
    """{village code: (births, deaths)} for one month, or None if neither dataset has it."""
    for ds in BIRTH_SOURCES:
        if os.path.exists(os.path.join(RAW, ds, f"{ym}.csv.gz")):
            out = {}
            for r in load(ds, ym):
                deaths = int(r["death_total"]) if "death_total" in r else int(r["death_m"]) + int(r["death_f"])
                out[r["district_code"]] = (int(r["birth_total"]), deaths)
            return out
    return None


def births_series(months):
    """month -> {village: (births, deaths)} for the given months. Months the API lacks (111/03,
    113/08) are estimated per village as the mean of the nearest earlier and later months.
    Returns (data, estimated months)."""
    data = {m: load_births(m) for m in months}
    est = [m for m in months if data[m] is None]
    known = [m for m in months if data[m] is not None]
    for m in est:
        before = next((data[k] for k in reversed(known) if k < m), None)
        after = next((data[k] for k in known if k > m), None)
        near = [x for x in (before, after) if x]
        codes = set().union(*[set(x) for x in near]) if near else set()
        data[m] = {
            c: tuple(round(sum(x[c][j] for x in near if c in x) / sum(1 for x in near if c in x)) for j in (0, 1))
            for c in codes
        }
    return data, est


def num(r, k):
    return int(r[k + "_m"]) + int(r[k + "_f"])


def roc_label(ym):
    return f"{int(ym[:-2])}年{int(ym[-2:])}月"


def main():
    # end month: latest cached population file, or override with argv[1] (e.g. for testing)
    global COUNTIES
    # default: the latest month present in both datasets
    def newest(ds):
        return max(f[:5] for f in os.listdir(os.path.join(RAW, ds)) if f.endswith(".csv.gz"))

    end = sys.argv[1] if len(sys.argv) > 1 else min(newest("ODRP013"), newest("ODRP011"))
    periods = [
        {"id": "1y", "label": "近 1 年", "start": ym_add(end, -12)},
        {"id": "3y", "label": "近 3 年", "start": ym_add(end, -36)},
        {"id": "5y", "label": "近 5 年", "start": ym_add(end, -60)},
        {"id": "all", "label": f"{roc_label(FIRST)}起", "start": FIRST},
    ]
    periods = [p for p in periods if p["start"] >= FIRST and (p["id"] == "all" or p["start"] > FIRST)]
    for p in periods:
        p["end"] = end

    pops = {}
    names = {}
    for ym in {p["start"] for p in periods} | {end}:
        pops[ym] = {}
        for r in load("ODRP013", ym):
            pops[ym][r["district_code"]] = int(r["people_total"])
            names.setdefault(r["district_code"], (r["site_id"], r["village"]))
    # latest names win
    for r in load("ODRP013", end):
        names[r["district_code"]] = (r["site_id"], r["village"])

    # cumulative monthly flows from FIRST, so any period is a difference of two prefix sums
    months = months_between(FIRST, end)
    cum_social = {FIRST: defaultdict(int)}
    cum_adj = {FIRST: defaultdict(int)}
    cum_birth = {FIRST: defaultdict(int)}
    cum_death = {FIRST: defaultdict(int)}
    births, births_est = births_series(months)
    prev = FIRST
    for ym in months:
        cs, ca = defaultdict(int, cum_social[prev]), defaultdict(int, cum_adj[prev])
        cb, cd = defaultdict(int, cum_birth[prev]), defaultdict(int, cum_death[prev])
        for r in load("ODRP011", ym):
            c = r["district_code"]
            cs[c] += num(r, "in_total") - num(r, "out_total") + num(r, "in_migrants") - num(r, "out_migrants")
            ca[c] += num(r, "vlg_chg_add") - num(r, "vlg_chg_dec")
        for c, (b, d) in births[ym].items():
            cb[c] += b
            cd[c] += d
        cum_social[ym], cum_adj[ym] = cs, ca
        cum_birth[ym], cum_death[ym] = cb, cd
        prev = ym

    # --- ODRP014 (households, single-year ages by sex): read once per month
    age_dir = os.path.join(RAW, "ODRP014")
    age_files = sorted(f[:5] for f in os.listdir(age_dir) if f.endswith(".csv.gz")) if os.path.isdir(age_dir) else []
    age_month = max((m for m in age_files if m <= end), default=None)
    raw14 = {}

    def raw14_at(ym):
        """village code -> (population, households, people by age 0..100+, women aged 15-49)."""
        if ym not in raw14:
            out = {}
            if ym in age_files:
                for r in load("ODRP014", ym):
                    ages, women = [0] * 101, 0
                    for k, v in r.items():
                        if k.startswith("people_age_"):
                            _, _, a, sex = k.split("_")
                            a = 100 if a.startswith("100") else int(a)
                            ages[a] += int(v)
                            if sex == "f" and 15 <= a <= 49:
                                women += int(v)
                    out[r["district_code"]] = (int(r["people_total"]), int(r["household_no"]), ages, women)
            raw14[ym] = out
        return raw14[ym]

    def women_of(codes, ym):
        data = raw14_at(ym) if ym else {}
        got = [data[c][3] for c in codes if c in data]
        return sum(got) if got else None

    def stats_for(codes_by_unit, s):
        """codes_by_unit: unit -> list of village codes. Returns unit -> record."""
        pe_, ps_ = pops[end], pops[s]
        res = {}
        for unit, codes in codes_by_unit.items():
            pop_e = sum(pe_.get(c, 0) for c in codes)
            pop_s = sum(ps_.get(c, 0) for c in codes)
            social = sum(cum_social[end].get(c, 0) - cum_social[s].get(c, 0) for c in codes)
            adj = sum(cum_adj[end].get(c, 0) - cum_adj[s].get(c, 0) for c in codes)
            if pop_s <= 0:
                res[unit] = None  # village did not exist at the start of the period
                continue
            natural = pop_e - pop_s - social - adj
            born = sum(cum_birth[end].get(c, 0) - cum_birth[s].get(c, 0) for c in codes)
            died = sum(cum_death[end].get(c, 0) - cum_death[s].get(c, 0) for c in codes)
            years = len(months_between(s, end)) / 12
            # general fertility rate: births per 1,000 women aged 15-49 a year (women: the average of
            # the period's two ends; the end only where the boundary moved). Under 100 women it is
            # too unstable to show (a birth or two swings it), so it is left out.
            ws, we = women_of(codes, s), women_of(codes, age_month)
            wf = None if ws is None or we is None else (we if adj else (ws + we) / 2)
            gf = round(born * 1000 / wf / years, 3) if wf and wf >= GF_MIN_WOMEN else None
            res[unit] = {
                "ps": pop_s, "pe": pop_e, "soc": social, "nat": natural, "adj": adj,
                "g": round((pop_e - pop_s - adj) / pop_s, 6),
                "s": round(social / pop_s, 6),
                # births / deaths, and the crude birth rate: births per 1,000 people per year
                "b": born, "d": died, "br": round(born * 1000 / pop_s / years, 3),
                "wf": wf, "gf": gf,
            }
        return res

    vill_codes = sorted(pops[end])
    units = {
        "village": {c: [c] for c in vill_codes},
        "town": defaultdict(list),
        "county": defaultdict(list),
    }
    # include villages that existed only at a period start, so merged-away villages count in their town
    all_codes = set().union(*[set(v) for v in pops.values()])
    for c in all_codes:
        units["town"][TOWN_ALIAS.get(c[:8], c[:8])].append(c)
        units["county"][c[:5]].append(c)

    if COUNTIES is None:
        COUNTIES = sorted(units["county"])
    result = {lvl: {p["id"]: stats_for(u, p["start"]) for p in periods} for lvl, u in units.items()}

    def pct(vals, q):
        vals = sorted(vals)
        if not vals:
            return 0
        i = (len(vals) - 1) * q
        lo = int(i)
        hi = min(lo + 1, len(vals) - 1)
        return round(vals[lo] + (vals[hi] - vals[lo]) * (i - lo), 6)

    def scale(recs):
        out = {}
        # n: 人口增加數 (net of boundary changes), c: 社會增加數, g / s: the matching rates;
        # z / x: 自然增加數 / 自然增加率 (births − deaths, implied from the other flows)
        get = {"n": lambda r: r["pe"] - r["ps"] - r["adj"], "c": lambda r: r["soc"], "g": lambda r: r["g"], "s": lambda r: r["s"],
               "z": lambda r: r["nat"], "x": lambda r: r["nat"] / r["ps"]}
        for key, fn in get.items():
            v = [fn(r) for r in recs if r and r["ps"] >= MIN_POP]
            out[key] = {"lo": pct(v, 0.05), "hi": pct(v, 0.95), "n": len(v)}
        # births are never negative, so their colours centre on a typical value instead of 0:
        # the median for the count, the overall rate of the set for the birth rate
        rs = [r for r in recs if r and r["ps"] >= MIN_POP]
        v = [r["b"] for r in rs]
        out["b"] = {"lo": pct(v, 0.05), "hi": pct(v, 0.95), "c": pct(v, 0.5), "n": len(v)}
        v = [r["br"] for r in rs]
        c = sum(r["br"] * r["ps"] for r in rs) / sum(r["ps"] for r in rs) if rs else 0
        out["br"] = {"lo": pct(v, 0.05), "hi": pct(v, 0.95), "c": round(c, 3), "n": len(v)}
        # general fertility rate: centred on the set's overall rate (weighted by women)
        gs = [r for r in recs if r and r.get("gf") is not None]
        v = [r["gf"] for r in gs]
        c = sum(r["gf"] * r["wf"] for r in gs) / sum(r["wf"] for r in gs) if gs else 0
        out["gf"] = {"lo": pct(v, 0.05), "hi": pct(v, 0.95), "c": round(c, 3), "n": len(v)}
        return out

    scales = {"town": {}, "village": {"national": {}}}
    for p in periods:
        pid = p["id"]
        scales["town"][pid] = scale(result["town"][pid].values())
        scales["village"]["national"][pid] = scale(result["village"][pid].values())
        for cc in COUNTIES:
            scales["village"].setdefault(cc, {})[pid] = scale(
                [r for c, r in result["village"][pid].items() if c.startswith(cc)]
            )

    def town_name(code):
        if code in TOWN_NAME:
            return TOWN_NAME[code]
        for c in units["town"][code]:
            if c in names:
                return names[c][0]
        return code

    def county_name(code):
        n = town_name(next(t for t in units["town"] if t.startswith(code)))
        return n[:3]

    def pack(rec):
        # [期初, 期末, 自然增加, 社會增加, 村里調整, 增長率, 社會增加率, 出生, 出生率‰/年, 死亡, (playback
        # only: births a year), 一般生育率‰/年 (None under GF_MIN_WOMEN women)]
        return None if rec is None else [rec["ps"], rec["pe"], rec["nat"], rec["soc"], rec["adj"], rec["g"], rec["s"], rec["b"], rec["br"], rec["d"], None, rec["gf"]]

    def age_at(ym):
        """village code -> [population, 65+, 0-14, households, women 15-49, median age, ages] for a
        month (empty if not downloaded); ages (people by age 0..100+) is dropped before output."""
        out = {}
        for c, (pop, hh, ages, women) in raw14_at(ym).items():
            out[c] = [pop, sum(ages[65:]), sum(ages[:15]), hh, women, median_age(ages), ages]
        return out

    age = age_at(age_month) if age_month else {}
    age_start = {p["id"]: age_at(p["start"]) for p in periods}  # empty when that month is missing
    # a village whose boundary changed in a period gained or lost households with the land: its
    # household change over that period is unknown (population has transfer counts, households not)
    # (towns and counties keep theirs: transfers between their villages cancel out)
    age_start_v = {p["id"]: dict(age_start[p["id"]]) for p in periods}
    for p in periods:
        for c, a0 in age_start_v[p["id"]].items():
            rec = result["village"][p["id"]].get(c)
            if rec is not None and rec["adj"] != 0:
                age_start_v[p["id"]][c] = a0[:3] + [None] + a0[4:]

    def age_of(codes, src=None):
        src = age if src is None else src
        rows = [src[c] for c in codes if c in src]
        if not rows:
            return None
        # households unknown (None) for any part makes the sum unknown; the median comes from the
        # summed ages
        hh = None if any(x[3] is None for x in rows) else sum(x[3] for x in rows)
        ages = [sum(x[6][a] for x in rows) for a in range(101)]
        return [sum(x[j] for x in rows) for j in range(3)] + [hh, sum(x[4] for x in rows), median_age(ages)]

    def out6(a):  # what is written out: the ages are only for medians
        return a[:6] if a else a

    # from [pop, 65+, 0-14]: shares o = 65+, y = 0-14, w = 15-64 (the rest), and the dependency
    # ratio d = (0-14 + 65+) / 15-64
    # and from the households a[3]: hp = people per household
    # ai = aging index (65+ per 100 aged 0-14), ma = median age
    def share(a, key):
        if key == "ai":
            return a[1] / a[2] * 100 if a[2] else None
        if key == "ma":
            return a[5]
        if key == "hp":
            return a[0] / a[3]
        if key == "d":
            return (a[1] + a[2]) / (a[0] - a[1] - a[2])
        return (a[1] if key == "o" else a[2] if key == "y" else a[0] - a[1] - a[2]) / a[0]

    def age_scale(recs):
        recs = [a for a in recs if a and a[0] >= MIN_POP]
        recs = [a for a in recs if a[0] - a[1] - a[2] > 0 and a[3]]
        vals = {k: [x for x in (share(a, k) for a in recs) if x is not None] for k in AGE_KEYS}
        return {k: {"lo": pct(v, 0.05), "hi": pct(v, 0.95)} for k, v in vals.items()}

    def change_scale(pairs):
        """pairs of ([pop, 65+, 0-14] at start, at end): limits of the share change."""
        pairs = [(a, b) for a, b in pairs if a and b and a[0] >= MIN_POP and b[0] > 0 and a[0] - a[1] - a[2] > 0 and b[0] - b[1] - b[2] > 0]
        out = {}
        for key in AGE_KEYS:
            if key != "hp":
                v = [share(b, key) - share(a, key) for a, b in pairs if share(a, key) is not None and share(b, key) is not None]
                out[key] = {"lo": pct(v, 0.05), "hi": pct(v, 0.95)}
        # households: only where both ends are known (no boundary change in between)
        hh = [(a, b) for a, b in pairs if a[3] and b[3]]
        out["hn"] = {"lo": pct([b[3] - a[3] for a, b in hh], 0.05), "hi": pct([b[3] - a[3] for a, b in hh], 0.95)}
        out["hg"] = {"lo": pct([(b[3] - a[3]) / a[3] for a, b in hh], 0.05), "hi": pct([(b[3] - a[3]) / a[3] for a, b in hh], 0.95)}
        out["hp"] = {"lo": pct([share(b, "hp") - share(a, "hp") for a, b in hh], 0.05), "hi": pct([share(b, "hp") - share(a, "hp") for a, b in hh], 0.95)}
        return out

    age_meta = None
    if age:
        nat = age_of(list(age))
        age_meta = {
            "month": age_month,
            "label": roc_label(age_month),
            "nat": nat,
            "avg": {k: round(share(nat, k), 6) for k in AGE_KEYS},
            "scales": {
                "village": age_scale([age[c] for c in vill_codes if c in age]),
                "town": age_scale([age_of(cs) for cs in units["town"].values()]),
            },
            # periods whose start month has age data: change in share points (end − start)
            "change": {
                p["id"]: {
                    "village": change_scale([(age_start_v[p["id"]].get(c), age.get(c)) for c in vill_codes]),
                    "town": change_scale([(age_of(cs, age_start[p["id"]]), age_of(cs)) for cs in units["town"].values()]),
                }
                for p in periods if age_start[p["id"]] and p["end"] == age_month
            },
        }

    os.makedirs(os.path.join(OUT, "village"), exist_ok=True)
    meta = {
        "end": end,
        "endLabel": roc_label(end),
        "periods": periods,
        "fields": ["期初人口", "期末人口", "自然增加", "社會增加", "村里調整", "增長率", "社會增加率"],
        "scales": scales,
        "villageCounties": COUNTIES,
        "counties": {
            cc: {"name": county_name(cc), "v": [pack(result["county"][p["id"]][cc]) for p in periods]}
            for cc in sorted(units["county"])
        },
        "age": age_meta,
        # births / deaths months the API lacks, estimated from the months either side
        "birthsEstimated": [roc_label(m) for m in births_est],
        "source": "內政部戶政司 戶籍人口統計（ODRP011、ODRP013、ODRP014）",
    }
    for cc in meta["counties"]:
        meta["counties"][cc]["a"] = age_of(units["county"][cc])  # (age_of already leaves the ages out)
        meta["counties"][cc]["ah"] = [age_of(units["county"][cc], age_start[p["id"]]) for p in periods]
    with open(os.path.join(OUT, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, separators=(",", ":"))

    # k: number of villages on today's map (the frontend caps how many it draws at once)
    village_count = defaultdict(int)
    for c in vill_codes:
        village_count[TOWN_ALIAS.get(c[:8], c[:8])] += 1
    towns = {
        t: {"n": town_name(t), "k": village_count[t], "a": age_of(units["town"][t]), "ah": [age_of(units["town"][t], age_start[p["id"]]) for p in periods], "v": [pack(result["town"][p["id"]][t]) for p in periods]}
        for t in sorted(units["town"])
    }
    with open(os.path.join(OUT, "towns.json"), "w", encoding="utf-8") as f:
        json.dump(towns, f, ensure_ascii=False, separators=(",", ":"))

    for cc in COUNTIES:
        vill = {
            c: {"n": names[c][1], "t": c[:8], "a": out6(age.get(c)), "ah": [out6(age_start_v[p["id"]].get(c)) for p in periods], "v": [pack(result["village"][p["id"]].get(c)) for p in periods]}
            for c in vill_codes
            if c.startswith(cc)
        }
        with open(os.path.join(OUT, "village", f"{cc}.json"), "w", encoding="utf-8") as f:
            json.dump(vill, f, ensure_ascii=False, separators=(",", ":"))
    print("end", end, "towns", len(towns), "villages", len(vill_codes))
    for k, v in scales["town"].items():
        print("town", k, v)
    for k, v in scales["village"]["68000"].items():
        print("ty village", k, v)


if __name__ == "__main__":
    main()
