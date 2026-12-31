"""Regenerate the PLOT10 and PLOT11 snippets' inputs from the bundled NYC data.

Run python3 gallery/scripts/prepare-plot-summaries.py from the repository root.
"""

import csv
import json
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "public" / "data"


def write_collection(name, rows):
    features = [
        {"type": "Feature", "geometry": None, "properties": row}
        for row in rows
    ]
    # Keep one feature per line so changes to individual summaries are visible.
    records = ",\n".join("  " + json.dumps(feature, ensure_ascii=False) for feature in features)
    (DATA / name).write_text('{"type": "FeatureCollection", "features": [\n' + records + '\n]}\n', encoding="utf-8")


def noise_profiles():
    # New York local clock hours. Include zero counts when averaging across days.
    days = defaultdict(lambda: [0] * 24)
    with (DATA / "noise_manhattan_clean.csv").open(newline="") as source:
        for row in csv.DictReader(source):
            time = datetime.strptime(row["date"], "%m/%d/%Y %I:%M:%S %p")
            days[time.date()][time.hour] += 1
    write_collection("manhattan-noise-hourly.geojson", [
        {"date": day.isoformat(), "group": "Weekends" if day.weekday() >= 5 else "Weekdays", "hourly": counts}
        for day, counts in sorted(days.items())
    ])


def airport_durations():
    airports = {"132": "JFK", "138": "LaGuardia"}
    destinations = {"161": "midtown-center", "162": "midtown-east"}
    routes = defaultdict(Counter)
    with (DATA / "taxi-gallery-trips.csv").open(newline="") as source:
        for row in csv.DictReader(source):
            origin, destination = row["pickup"], row["dropoff"]
            if origin in airports and destination in destinations:
                # The last interval includes trips lasting exactly two hours.
                routes[origin, destination][min(int(row["seconds"]) // 900, 7)] += 1
    for destination, name in destinations.items():
        rows = []
        for origin, airport in airports.items():
            bins = routes[origin, destination]
            total = sum(bins.values())
            for i in range(8):
                rows.append({"airport": airport, "minutes": f"{15*i}–{15*(i+1)}", "share": bins[i] / total})
        write_collection(f"taxi-{name}.geojson", rows)


if __name__ == "__main__":
    noise_profiles()
    airport_durations()
