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
from build_data import FIRST, MIN_POP, OUT, RAW, TOWN_ALIAS, load, months_between, num  # noqa: E402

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
        self.s = [0] * n  # per-month values (for encoding)
        self.a = [0] * n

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
        """(n, c, g, s, z, x, base population) for the change from month b to month m, or None.
        z / x: natural increase (births − deaths) = n − c, and its rate."""
        if self.P[b] is None or self.P[m] is None or self.P[b] <= 0:
            return None
        n = self.P[m] - self.P[b] - (self.A[m] - self.A[b])
        c = self.S[m] - self.S[b]
        return n, c, n / self.P[b], c / self.P[b], n - c, (n - c) / self.P[b], self.P[b]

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
        }


def build_series(months, codes_of_unit, pop, flow):
    """codes_of_unit: unit -> list of village codes; pop[k]: code -> population; flow[k]: code -> (soc, adj)."""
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
                se.S[k] = se.S[k - 1] + se.s[k]
                se.A[k] = se.A[k - 1] + se.a[k]
        se.fill_gaps()
        out[unit] = se
    return out


def scales_for(series, months):
    """Fixed colour-scale limits per mode/step/metric over a set of units (national)."""
    keys = ("n", "c", "g", "s", "z", "x")
    res = {"cum": {}, "step": {}}
    last = len(months) - 1
    # 累計: the scale of the final frame, each unit measured from its own first month
    vals = defaultdict(list)
    for se in series:
        b = se.start
        v = se.values(last, b) if b is not None and b < last else None
        if v and v[6] >= MIN_POP:
            for j, key in enumerate(keys):
                vals[key].append(v[j])
    cum = {k: {"lo": pct(vals[k], 0.05), "hi": pct(vals[k], 0.95)} for k in keys}
    for step in ("year", "month"):
        res["cum"][step] = cum
        # 當期: all frames pooled, so the scale stays fixed through the animation
        vals = defaultdict(list)
        for m, b in frames(months, step):
            for se in series:
                v = se.values(m, b)
                if v and v[6] >= MIN_POP:
                    for j, key in enumerate(keys):
                        vals[key].append(v[j])
        res["step"][step] = {k: {"lo": pct(vals[k], 0.05), "hi": pct(vals[k], 0.95)} for k in keys}
    return res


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

    current = sorted(pop[-1])  # villages on today's map
    villages = build_series(months, {c: [c] for c in current}, pop, flow)
    town_codes = defaultdict(list)
    for c in set().union(*[set(p) for p in pop]):
        town_codes[TOWN_ALIAS.get(c[:8], c[:8])].append(c)
    towns = build_series(months, town_codes, pop, flow)

    os.makedirs(TL, exist_ok=True)
    meta = {
        "months": months,
        "scales": {"village": scales_for(villages.values(), months), "town": scales_for(towns.values(), months)},
    }
    with open(os.path.join(TL, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, separators=(",", ":"))
    with open(os.path.join(TL, "towns.json"), "w", encoding="utf-8") as f:
        json.dump({t: se.encode() for t, se in sorted(towns.items())}, f, separators=(",", ":"))
    for cc in sorted({c[:5] for c in current}):
        with open(os.path.join(TL, f"{cc}.json"), "w", encoding="utf-8") as f:
            json.dump({c: villages[c].encode() for c in current if c.startswith(cc)}, f, separators=(",", ":"))
    print("timeline", months[0], "->", months[-1], len(months), "months;", len(villages), "villages,", len(towns), "towns")
    print("village cum n", meta["scales"]["village"]["cum"]["year"]["n"], "| step year n", meta["scales"]["village"]["step"]["year"]["n"], "| step month n", meta["scales"]["village"]["step"]["month"]["n"])


if __name__ == "__main__":
    main()
