#!/usr/bin/env python3
"""data/places.csv -> seed/places.sql (multi-row INSERTs, batches of 500)."""
import csv, os, sys

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, "data", "places.csv")
out = os.path.join(root, "seed", "places.sql")
os.makedirs(os.path.dirname(out), exist_ok=True)

def q(s):
    return "'" + s.replace("'", "''") + "'"

rows = []
with open(src, newline="", encoding="utf-8") as f:
    for r in csv.DictReader(f):
        rows.append((r["name"].strip(), r["state"].strip(), float(r["lat"]), float(r["lng"])))

with open(out, "w", encoding="utf-8") as o:
    for i in range(0, len(rows), 500):
        chunk = rows[i:i + 500]
        o.write("INSERT INTO places (name, state, lat, lng, name_lc) VALUES\n")
        o.write(",\n".join(f"({q(n)},{q(s)},{lat},{lng},{q(n.lower())})" for n, s, lat, lng in chunk))
        o.write(";\n")
print(f"wrote {len(rows)} places to {out}", file=sys.stderr)
