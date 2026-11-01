"""Build data/places.csv (name,state,lat,lng) from Census 2024 Gazetteer files.

Places = incorporated places + CDPs. County subdivisions add New England / mid-Atlantic towns
and townships (active governments only, FUNCSTAT A). Source files are public domain.
"""
import csv, re, sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
raw = root / "data" / "raw"
SUFFIX = re.compile(r"\s+(city and borough|consolidated government|metropolitan government|unified government|"
                    r"urban county|city|town|village|borough|township|CDP|municipality|plantation|"
                    r"comunidad|zona urbana|charter township|gore|grant|location|purchase|unorganized territory)"
                    r"(\s*\(balance\))?$", re.I)

def clean(name):
    name = re.sub(r"\s*\(.*?\)$", "", name.strip())
    prev = None
    while prev != name:
        prev, name = name, SUFFIX.sub("", name).strip()
    return name

seen, rows = set(), []
for fname, keep in (("2024_Gaz_place_national.txt", lambda r: True),
                    ("2024_Gaz_cousubs_national.txt", lambda r: r["FUNCSTAT"].strip() == "A")):
    with open(raw / fname, newline="", encoding="latin-1") as f:
        for r in csv.DictReader(f, delimiter="\t"):
            r = {k.strip(): (v or "").strip() for k, v in r.items()}
            if not keep(r) or r["USPS"] == "PR":
                continue
            name = clean(r["NAME"])
            key = (name.lower(), r["USPS"])
            if not name or key in seen:
                continue
            seen.add(key)
            rows.append((name, r["USPS"], round(float(r["INTPTLAT"]), 4), round(float(r["INTPTLONG"]), 4)))

rows.sort(key=lambda x: (x[1], x[0]))
with open(root / "data" / "places.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["name", "state", "lat", "lng"]); w.writerows(rows)
print(len(rows), "places", file=sys.stderr)
