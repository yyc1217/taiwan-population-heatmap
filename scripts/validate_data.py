#!/usr/bin/env python3
"""Sanity checks on the raw RIS data before the site is rebuilt (run by update-data.yml).

The RIS API has changed its format before (113/08 came with Chinese field names), so a bad month
must stop the automatic update instead of being published. For every month it checks:

  1. every row has a 11-digit village code and the numeric fields the site uses
  2. the number of villages is plausible and close to the previous month
  3. ODRP013 (population) and ODRP011 (migration) cover the same villages
  4. boundary transfers (村里調整) cancel out nationally: Σ(增 − 減) = 0
  5. total population changes by less than 0.5% from the previous month
  6. the implied natural increase, Δpopulation − net migration − transfers (= births − deaths),
     is plausible nationally, and for almost every village (a misread migration field breaks
     this for thousands of villages at once)

Thresholds sit well outside what 107/01–115/10 shows: 7,734–7,832 villages a month, national
natural increase −11,481 … +2,377 a month, at most 11 villages a month off by more than
max(20, 1% of population), population change within ±0.25%, transfers always summing to 0.

Births and deaths (ODRP012 / ODRP060), for every month that has them:
  7. births 5,000–25,000 and deaths 8,000–35,000 nationally in a month (observed 9,601–17,547
     and 12,886–17,200 up to 111/04)
  8. births − deaths matches the implied natural increase of check 6: within 2,500 in a month
     and within 1,000 summed over all months (observed: equal every month except 113/08 and
     113/09, which are off by −1,680 / +1,667 and cancel out; a swapped or misread column is
     off by thousands every month)
  9. at most 4 months without births / deaths data (the API lacks 111/03)

Age structure and households (ODRP014): the latest month's ages add up to the population; every
month's households total 7–13 million, each village has between 1 and its population, and the total
moves at most 6 % between two files (observed 8.65–9.94 million, at most +3.7 %).

Exit status 1 with a list of problems if any check fails.
"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_data import FIRST, RAW, load, load_births, months_between, num  # noqa: E402

POP_FIELDS = ["people_total"]
FLOW_FIELDS = [f"{k}_{s}" for k in ("in_total", "out_total", "in_migrants", "out_migrants", "vlg_chg_add", "vlg_chg_dec") for s in ("m", "f")]


def main():
    def newest(ds):
        return max(f[:5] for f in os.listdir(os.path.join(RAW, ds)) if f.endswith(".csv.gz"))

    end = sys.argv[1] if len(sys.argv) > 1 else min(newest("ODRP013"), newest("ODRP011"))
    months = [FIRST] + months_between(FIRST, end)
    problems = []

    def bad(ym, msg):
        problems.append(f"{ym}: {msg}")

    def rows_ok(ym, ds, rows, fields):
        ok = True
        for r in rows:
            c = r.get("district_code", "")
            if len(c) != 11 or not c.isdigit():
                bad(ym, f"{ds} has a malformed village code {c!r}")
                return False
            for f in fields:
                v = r.get(f)
                if v is None or not str(v).lstrip("-").isdigit():
                    bad(ym, f"{ds} field {f!r} missing or not a number (village {c}: {v!r})")
                    ok = False
                    break
            if not ok:
                return False
        return True

    prev = None
    no_births = []
    drift = 0  # running sum of (births − deaths) − implied natural increase
    for k, ym in enumerate(months):
        pop_rows = load("ODRP013", ym)
        if not rows_ok(ym, "ODRP013", pop_rows, POP_FIELDS):
            prev = None
            continue
        pop = {r["district_code"]: int(r["people_total"]) for r in pop_rows}
        if not 7000 <= len(pop) <= 9000:
            bad(ym, f"ODRP013 has {len(pop)} villages (expected about 7,700–7,800)")
        if prev is not None and abs(len(pop) - len(prev)) > 0.02 * len(prev):
            bad(ym, f"village count jumped from {len(prev)} to {len(pop)}")
        if k:
            flow_rows = load("ODRP011", ym)
            if rows_ok(ym, "ODRP011", flow_rows, FLOW_FIELDS):
                flow = {r["district_code"]: r for r in flow_rows}
                diff = set(flow) ^ set(pop)
                if len(diff) > 20:
                    bad(ym, f"ODRP011 and ODRP013 differ in {len(diff)} villages")
                soc = {c: num(r, "in_total") - num(r, "out_total") + num(r, "in_migrants") - num(r, "out_migrants") for c, r in flow.items()}
                adj = {c: num(r, "vlg_chg_add") - num(r, "vlg_chg_dec") for c, r in flow.items()}
                if abs(sum(adj.values())) > 10:
                    bad(ym, f"boundary transfers do not cancel out nationally (Σ = {sum(adj.values())})")
                if prev is not None:
                    total, ptotal = sum(pop.values()), sum(prev.values())
                    if abs(total - ptotal) > 0.005 * ptotal:
                        bad(ym, f"total population changed {total - ptotal:+,} ({(total - ptotal) / ptotal:+.2%}) in one month")
                    natural = total - ptotal - sum(soc.values()) - sum(adj.values())
                    if not -20000 <= natural <= 8000:
                        bad(ym, f"implied national natural increase {natural:+,} is implausible")
                    vital = load_births(ym)
                    if vital is None:
                        no_births.append(ym)
                    else:
                        born = sum(b for b, _ in vital.values())
                        died = sum(d for _, d in vital.values())
                        if not 5000 <= born <= 25000:
                            bad(ym, f"{born:,} births nationally is implausible")
                        if not 8000 <= died <= 35000:
                            bad(ym, f"{died:,} deaths nationally is implausible")
                        gap = (born - died) - natural
                        drift += gap
                        if abs(gap) > 2500:
                            bad(ym, f"births − deaths ({born - died:+,}) differs from the population change ({natural:+,})")
                    off = [c for c in flow if c in pop and c in prev
                           and abs(pop[c] - prev[c] - soc[c] - adj[c]) > max(20, 0.01 * prev[c])]
                    if len(off) > 50:
                        bad(ym, f"{len(off)} villages have an implausible implied natural increase (e.g. {off[:3]})")
        prev = pop

    if abs(drift) > 1000:
        problems.append(f"births − deaths drift {drift:+,} from the population changes over all months")
    if len(no_births) > 4:
        problems.append(f"births / deaths missing for {len(no_births)} months: {', '.join(no_births)}")

    # age structure: the latest ODRP014 month must add up and agree with ODRP013
    age_dir = os.path.join(RAW, "ODRP014")
    age_months = sorted(f[:5] for f in os.listdir(age_dir) if f.endswith(".csv.gz")) if os.path.isdir(age_dir) else []
    if age_months:
        ym = age_months[-1]
        rows = load("ODRP014", ym)
        pop = {r["district_code"]: int(r["people_total"]) for r in load("ODRP013", ym)}
        off = 0
        for r in rows:
            ages = [k for k in r if k.startswith("people_age_")]
            if len(ages) < 200:
                bad(ym, f"ODRP014 has only {len(ages)} age fields")
                break
            if sum(int(r[k]) for k in ages) != int(r["people_total"]) or pop.get(r["district_code"]) != int(r["people_total"]):
                off += 1
        if off > 20:
            bad(ym, f"ODRP014: {off} villages whose ages do not add up to the population")

    # households (ODRP014 household_no), every month we have: 8.6–9.9 million in 107–115, never 0
    # or above the population, at most +3.7 % between two files
    prev_hh = None
    for ym in age_months:
        rows = load("ODRP014", ym)
        try:
            hh = {r["district_code"]: int(r["household_no"]) for r in rows}
        except (KeyError, ValueError):
            bad(ym, "ODRP014 household_no missing or not a number")
            prev_hh = None
            continue
        total = sum(hh.values())
        if not 7_000_000 <= total <= 13_000_000:
            bad(ym, f"{total:,} households nationally is implausible")
        odd = sum(1 for r in rows if not 0 < int(r["household_no"]) <= max(int(r["people_total"]), 1))
        if odd > 20:
            bad(ym, f"ODRP014: {odd} villages with no households or more households than people")
        if prev_hh and abs(total - prev_hh) > 0.06 * prev_hh:
            bad(ym, f"households changed {total - prev_hh:+,} since the previous file")
        prev_hh = total

    # single-year ages: the national median age stays plausible (43.2–46.2 in 110–115), and the
    # women aged 15-49 behind the general fertility rate are 4–7 million (5.2–5.6 million)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from build_data import median_age  # noqa: E402
    for ym in age_months:
        ages, women = [0] * 101, 0
        for r in load("ODRP014", ym):
            for k, v in r.items():
                if k.startswith("people_age_"):
                    _, _, a, sex = k.split("_")
                    a = 100 if a.startswith("100") else int(a)
                    ages[a] += int(v)
                    if sex == "f" and 15 <= a <= 49:
                        women += int(v)
        ma = median_age(ages)
        if ma is None or not 35 <= ma <= 60:
            bad(ym, f"national median age {ma} is implausible")
        if not 4_000_000 <= women <= 7_000_000:
            bad(ym, f"{women:,} women aged 15-49 nationally is implausible")

    if problems:
        print(f"Data check FAILED ({len(problems)} problems):")
        for p in problems:
            print("  -", p)
        sys.exit(1)
    print(f"Data check passed: {months[0]} – {months[-1]}, {len(months)} months.")


if __name__ == "__main__":
    main()
