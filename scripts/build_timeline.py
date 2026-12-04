#!/usr/bin/env python3
"""Monthly time series for the playback feature (public/data/timeline/).

For every village (per county file) and every town (towns.json) it stores, from the month the
unit first appears (index i into `months`):
  p  population: [P[i], P[i+1]-P[i], P[i+2]-P[i+1], ...]      (ODRP013, month-end)
  s  net migration per month for months i+1 .. end            (ODRP011, 遷入−遷出 incl. 區內)
  a  boundary-change transfers as [[month index, people], ...] (ODRP011 村里調整, sparse)

The frontend rebuilds cumulative series from these and, for a frame ending in month m with base
month b, computes
  人口增加數 n = P[m] − P[b] − (A[m] − A[b])   人口增長率 = n / P[b]
  社會增加數 c = S[m] − S[b]                   社會增加率 = c / P[b]
where b is the unit's first month (累計 mode) or the previous frame's month (當期 mode).

meta.json holds the month list and fixed national colour scales for each mode / step / metric,
so every frame of an animation shares one scale. Frames are defined exactly as in src/main.js:
  month: (k, k-1) for k = 1 .. N-1
  year:  each December (or the last month) k, with the previous such month (or 0) as base
"""
import json, os, sys
from collections import defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_data import FIRST, GF_MIN_WOMEN, MIN_POP, OUT, RAW, TOWN_ALIAS, births_series, load, median_age, months_between, num  # noqa: E402

TL = os.path.join(OUT, "timeline")


def frames(months, step):
    n = len(months)
    if step == "month":
        return [(k, k - 1) for k in range(1, n)]
    ends = [k for k in range(1, n) if months[k].endswith("12") or k == n - 1]
    return [(k, ends[j - 1] if j else 0) for j, k in enumerate(ends)]


def pct(vals, q):
    vals = sorted(vals)
    if not vals:
        return 0
    i = (len(vals) - 1) * q
    lo = int(i)
    hi = min(lo + 1, len(vals) - 1)
    return round(vals[lo] + (vals[hi] - vals[lo]) * (i - lo), 6)


class Series:
    """Cumulative monthly series of one unit, aligned to the month list (None before it exists)."""

    def __init__(self, n):
        self.P = [None] * n
        self.S = [0] * n  # cumulative net migration since month 0
        self.A = [0] * n  # cumulative boundary transfers since month 0
        self.B = [0] * n  # cumulative births since month 0
        self.D = [0] * n  # cumulative deaths since month 0
        self.s = [0] * n  # per-month values (for encoding)
        self.a = [0] * n
        self.b = [0] * n
        self.d = [0] * n

    @property
    def start(self):
        return next((k for k, v in enumerate(self.P) if v is not None), None)

    def fill_gaps(self):
        i = self.start
        if i is None:
            return
        for k in range(i + 1, len(self.P)):
            if self.P[k] is None:  # missing month after the unit exists: carry the last value
                self.P[k] = self.P[k - 1]

    def values(self, m, b):
        """(n, c, g, s, z, x, births a year, birth rate, base population) for month b -> m, or None.
        z / x: natural increase = n − c, and its rate; birth rate: births per 1,000 a year.
        Births are per year (as the site plays them back): cumulative counts would only grow."""
        if self.P[b] is None or self.P[m] is None or self.P[b] <= 0 or m <= b:
            return None
        n = self.P[m] - self.P[b] - (self.A[m] - self.A[b])
        c = self.S[m] - self.S[b]
        born = self.B[m] - self.B[b]
        return n, c, n / self.P[b], c / self.P[b], n - c, (n - c) / self.P[b], born * 12 / (m - b), born * 1000 * 12 / self.P[b] / (m - b), self.P[b]

    def encode(self):
        i = self.start
        if i is None:
            return None
        p = [self.P[i]] + [self.P[k] - self.P[k - 1] for k in range(i + 1, len(self.P))]
        return {
            "i": i,
            "p": p,
            "s": self.s[i + 1:],
            "a": [[k, self.a[k]] for k in range(i + 1, len(self.a)) if self.a[k]],
            "b": self.b[i + 1:],  # births per month
            "d": self.d[i + 1:],  # deaths per month
        }


def build_series(months, codes_of_unit, pop, flow, vital):
    """codes_of_unit: unit -> list of village codes; pop[k]: code -> population;
    flow[k]: code -> (soc, adj); vital[k]: code -> (births, deaths)."""
    n = len(months)
    out = {}
    for unit, codes in codes_of_unit.items():
        se = Series(n)
        for k in range(n):
            vals = [pop[k][c] for c in codes if c in pop[k]]
            se.P[k] = sum(vals) if vals else None
            if k:
                se.s[k] = sum(flow[k].get(c, (0, 0))[0] for c in codes)
                se.a[k] = sum(flow[k].get(c, (0, 0))[1] for c in codes)
                se.b[k] = sum(vital[k].get(c, (0, 0))[0] for c in codes)
                se.d[k] = sum(vital[k].get(c, (0, 0))[1] for c in codes)
                se.S[k] = se.S[k - 1] + se.s[k]
                se.A[k] = se.A[k - 1] + se.a[k]
                se.B[k] = se.B[k - 1] + se.b[k]
                se.D[k] = se.D[k - 1] + se.d[k]
        se.fill_gaps()
        out[unit] = se
    return out


def scales_for(series, months):
    """Fixed colour-scale limits per mode/step/metric over a set of units (national)."""
    keys = ("n", "c", "g", "s", "z", "x", "b", "br")
    res = {"cum": {}, "step": {}}
    last = len(months) - 1
    # 累計: the scale of the final frame, each unit measured from its own first month
    vals = defaultdict(list)
    for se in series:
        b = se.start
        v = se.values(last, b) if b is not None and b < last else None
        if v and v[8] >= MIN_POP:
            for j, key in enumerate(keys):
                vals[key].append(v[j])
            vals["_w"].append((v[6], v[8]))
    cum = with_centre({k: {"lo": pct(vals[k], 0.05), "hi": pct(vals[k], 0.95)} for k in keys}, vals)
    for step in ("year", "month"):
        res["cum"][step] = cum
        # 當期: all frames pooled, so the scale stays fixed through the animation
        vals = defaultdict(list)
        for m, b in frames(months, step):
            for se in series:
                v = se.values(m, b)
                if v and v[8] >= MIN_POP:
                    for j, key in enumerate(keys):
                        vals[key].append(v[j])
                    vals["_w"].append((v[6], v[8]))
        res["step"][step] = with_centre({k: {"lo": pct(vals[k], 0.05), "hi": pct(vals[k], 0.95)} for k in keys}, vals)
    return res


def with_centre(sc, vals):
    """births never go below zero: centre their colours on the median count / the overall rate."""
    sc["b"]["c"] = pct(vals["b"], 0.5)
    w = vals["_w"]  # (births a year, population) pairs
    sc["br"]["c"] = round(sum(b for b, _ in w) * 1000 / sum(py for _, py in w), 3) if w else 0
    return sc


def main():
    def newest(ds):
        return max(f[:5] for f in os.listdir(os.path.join(RAW, ds)) if f.endswith(".csv.gz"))

    end = sys.argv[1] if len(sys.argv) > 1 else min(newest("ODRP013"), newest("ODRP011"))
    months = [FIRST] + months_between(FIRST, end)
    pop, flow = [], [{}]
    for k, ym in enumerate(months):
        pop.append({r["district_code"]: int(r["people_total"]) for r in load("ODRP013", ym)})
        if k:
            flow.append({
                r["district_code"]: (
                    num(r, "in_total") - num(r, "out_total") + num(r, "in_migrants") - num(r, "out_migrants"),
                    num(r, "vlg_chg_add") - num(r, "vlg_chg_dec"),
                )
                for r in load("ODRP011", ym)
            })

    births, _ = births_series(months[1:])
    vital = [{}] + [births[m] for m in months[1:]]

    current = sorted(pop[-1])  # villages on today's map
    villages = build_series(months, {c: [c] for c in current}, pop, flow, vital)
    town_codes = defaultdict(list)
    for c in set().union(*[set(p) for p in pop]):
        town_codes[TOWN_ALIAS.get(c[:8], c[:8])].append(c)
    towns = build_series(months, town_codes, pop, flow, vital)

    # --- age structure by year (ODRP014): the base month and every year-frame month that has data
    age_dir = os.path.join(RAW, "ODRP014")
    have = {f[:5] for f in os.listdir(age_dir) if f.endswith(".csv.gz")} if os.path.isdir(age_dir) else set()
    year_ks = [0] + [k for k, _ in frames(months, "year")]
    age_ks = [k for k in year_ks if months[k] in have]
    age_rows = {}
    for k in age_ks:
        rows = {}
        for r in load("ODRP014", months[k]):
            ages, women = [0] * 101, 0
            for key, v in r.items():
                if key.startswith("people_age_"):
                    _, _, a, sex = key.split("_")
                    a = 100 if a.startswith("100") else int(a)
                    ages[a] += int(v)
                    if sex == "f" and 15 <= a <= 49:
                        women += int(v)
            rows[r["district_code"]] = (int(r["people_total"]), int(r["household_no"]), women, ages)
        age_rows[k] = rows

    def age_series(codes):
        """per age year: [population, 65+, 0-14, households, women 15-49, median age, boundary transfers
        so far]. The last is the running sum of |net transfers| of the unit each month: equal at two
        years means no boundary change in between, so households (and women) can be compared."""
        moved, run = [0] * len(months), 0
        for k in range(1, len(months)):
            run += abs(sum(flow[k].get(c, (0, 0))[1] for c in codes))
            moved[k] = run
        out = []
        for k in age_ks:
            got = [age_rows[k][c] for c in codes if c in age_rows[k]]
            if not got:
                out.append(None)
                continue
            ages = [sum(x[3][a] for x in got) for a in range(101)]
            out.append([sum(x[0] for x in got), sum(ages[65:]), sum(ages[:15]), sum(x[1] for x in got),
                        sum(x[2] for x in got), median_age(ages), moved[k]])
        return out

    village_age = {c: age_series([c]) for c in current}
    town_age = {t: age_series(cs) for t, cs in town_codes.items()}

    def age_scales(series):
        """share-point change limits: 累計 (last vs first available year) and 當期 (year on year)."""
        def share(a, key):  # o = 65+, y = 0-14, w = 15-64; d = dependency ratio; hp = people per household
            if key == "ai":  # aging index; ma = median age
                return a[1] / a[2] * 100 if a[2] else None
            if key == "ma":
                return a[5]
            if key == "hp":
                return a[0] / a[3]
            if key == "d":
                return (a[1] + a[2]) / (a[0] - a[1] - a[2])
            return (a[1] if key == "o" else a[2] if key == "y" else a[0] - a[1] - a[2]) / a[0]
        res = {}
        for mode in ("cum", "step"):
            vals = {"o": [], "y": [], "w": [], "d": [], "ai": [], "ma": [], "hp": [], "hn": [], "hg": []}
            for ser in series:
                pts = [(i, a) for i, a in enumerate(ser) if a and a[0] > 0]
                if len(pts) < 2:
                    continue
                pairs = [(pts[0][1], pts[-1][1])] if mode == "cum" else [(pts[i - 1][1], pts[i][1]) for i in range(1, len(pts))]
                for a, b in pairs:
                    if a[0] >= MIN_POP and a[0] - a[1] - a[2] > 0 and b[0] - b[1] - b[2] > 0:
                        for k in ("o", "y", "w", "d", "ai", "ma"):
                            if share(a, k) is not None and share(b, k) is not None:
                                vals[k].append(share(b, k) - share(a, k))
                        if a[6] == b[6] and a[3] and b[3]:  # households: no boundary change in between
                            vals["hp"].append(share(b, "hp") - share(a, "hp"))
                            vals["hn"].append(b[3] - a[3])
                            vals["hg"].append((b[3] - a[3]) / a[3])
            res[mode] = {k: {"lo": pct(v, 0.05), "hi": pct(v, 0.95)} for k, v in vals.items()}
        return res

    def gf_scales(series, ages):
        """general fertility rate (births per 1,000 women 15-49 a year) by year frame: 累計 from the first
        age year, 當期 year on year. Women: the average of both ends (the end only across a boundary
        change); left out under GF_MIN_WOMEN women."""
        res = {}
        ks = {k: i for i, k in enumerate(age_ks)}
        yf = [(m, q) for m, q in frames(months, "year") if m in ks and q in ks]
        for mode in ("cum", "step"):
            vals, w_tot, b_tot = [], 0, 0
            for unit, se in series.items():
                ser = ages.get(unit)
                if not ser:
                    continue
                pairs = [(yf[-1][0], 0)] if mode == "cum" and yf else yf
                for m, b in pairs:
                    a0, a1 = ser[ks[b]], ser[ks[m]]
                    if not a0 or not a1:
                        continue
                    wf = (a0[4] + a1[4]) / 2 if a0[6] == a1[6] else a1[4]
                    if wf < GF_MIN_WOMEN or m <= b:
                        continue
                    born = se.B[m] - se.B[b]
                    vals.append(born * 1000 / wf / ((m - b) / 12))
                    w_tot += wf * (m - b) / 12
                    b_tot += born
            res[mode] = {"lo": pct(vals, 0.05), "hi": pct(vals, 0.95), "c": round(b_tot * 1000 / w_tot, 3) if w_tot else 0}
        return res

    os.makedirs(TL, exist_ok=True)
    meta = {
        "months": months,
        "scales": {"village": scales_for(villages.values(), months), "town": scales_for(towns.values(), months)},
        # month indices with age data (year frames), and share-change limits for age playback
        "ageMonths": age_ks,
        "ageScales": {"village": age_scales(village_age.values()), "town": age_scales(town_age.values())},
        # general fertility rate by year frame (needs births and the yearly women counts)
        "gfScales": {"village": gf_scales(villages, village_age), "town": gf_scales(towns, town_age)},
    }
    with open(os.path.join(TL, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    with open(os.path.join(TL, "towns.json"), "w", encoding="utf-8") as f:
        json.dump({t: se.encode() for t, se in sorted(towns.items())}, f, separators=(",", ":"))
    for cc in sorted({c[:5] for c in current}):
        with open(os.path.join(TL, f"{cc}.json"), "w", encoding="utf-8") as f:
            json.dump({c: villages[c].encode() for c in current if c.startswith(cc)}, f, separators=(",", ":"))
    os.makedirs(os.path.join(TL, "age"), exist_ok=True)
    with open(os.path.join(TL, "age", "towns.json"), "w", encoding="utf-8") as f:
        json.dump({t: town_age[t] for t in sorted(town_age)}, f, separators=(",", ":"))
    for cc in sorted({c[:5] for c in current}):
        with open(os.path.join(TL, "age", f"{cc}.json"), "w", encoding="utf-8") as f:
            json.dump({c: village_age[c] for c in current if c.startswith(cc)}, f, separators=(",", ":"))
    print("timeline", months[0], "->", months[-1], len(months), "months;", len(villages), "villages,", len(towns), "towns")
    print("village cum n", meta["scales"]["village"]["cum"]["year"]["n"], "| step year n", meta["scales"]["village"]["step"]["year"]["n"], "| step month n", meta["scales"]["village"]["step"]["month"]["n"])


if __name__ == "__main__":
    main()
