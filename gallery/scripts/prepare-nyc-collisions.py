"""Build a reproducible sample of NYC motor vehicle collisions.

Usage: python gallery/scripts/prepare-nyc-collisions.py
Requires only the Python standard library and network access to the NYC Open Data API.
"""

import csv
import io
import random
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

API = "https://data.cityofnewyork.us/resource/h9gi-nx95.csv"
START = "2026-08-29T00:00:00"
END = "2026-11-29T00:00:00"
SAMPLE_SIZE = 1000
SEED = 20261129
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "data" / "nyc-collisions-sample.csv"


def fetch_rows():
    where = (
        f"crash_date >= '{START}' AND crash_date < '{END}' "
        "AND latitude IS NOT NULL AND longitude IS NOT NULL"
    )
    query = urlencode({"$where": where, "$order": "crash_date DESC, collision_id", "$limit": 50000})
    with urlopen(f"{API}?{query}") as response:
        text = response.read().decode("utf-8")
    reader = csv.DictReader(io.StringIO(text))
    return reader.fieldnames, list(reader)


def main():
    fieldnames, rows = fetch_rows()
    if len(rows) < SAMPLE_SIZE:
        raise RuntimeError(f"Only {len(rows)} source rows; expected at least {SAMPLE_SIZE}")

    sample = random.Random(SEED).sample(rows, SAMPLE_SIZE)
    sample.sort(key=lambda row: (row["crash_date"], row["crash_time"], row["collision_id"]), reverse=True)
    # The API encodes LOCATION as a multiline object; keep one CSV line per incident.
    for row in sample:
        row["location"] = f"({row['latitude']}, {row['longitude']})"

    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT.open("w", newline="") as out:
        writer = csv.DictWriter(out, fieldnames=fieldnames, lineterminator="\n")
        writer.writeheader()
        writer.writerows(sample)

    dates = [row["crash_date"][:10] for row in sample]
    print(f"{len(sample):,} of {len(rows):,} rows -> {OUTPUT}")
    print(f"crash_date range: {min(dates)} to {max(dates)}")


if __name__ == "__main__":
    main()
