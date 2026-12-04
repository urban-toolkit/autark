#!/usr/bin/env python3
"""Combine original Urban Pulse time-series files using the published ranking.

This implements the final combination stage only; it does not compute topology.
"""
# Derived from VIDA-NYU/urban-pulse; see UPSTREAM-LICENSE.md.
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

RESOLUTIONS = {"ALL": 1, "HOUR": 24, "DAYOFWEEK": 7, "MONTH": 12}


def read_series(path: Path, expected_length: int):
    with path.open(encoding="utf-8") as stream:
        count, length = map(int, stream.readline().strip().split(","))
        if length != expected_length:
            raise ValueError(f"{path}: expected {expected_length} bins, found {length}")
        dimensions = tuple(map(int, stream.readline().strip().split(",")))
        bounds = tuple(map(float, stream.readline().strip().split(",")))
        pulses = []
        for index in range(count):
            location = stream.readline().strip().split(",")
            if len(location) != 4:
                raise ValueError(f"{path}: incomplete pulse {index}")
            vertices = [int(value) for value in stream.readline().strip().split(",")]
            arrays = []
            for converter in (int, int, float, float):
                values = [converter(value) for value in stream.readline().strip().split(",")]
                if len(values) != length:
                    raise ValueError(f"{path}: pulse {index} has an invalid series length")
                arrays.append(values)
            maxima, significant, values, scalars = arrays
            if not vertices or any(v < 0 or v >= dimensions[0] * dimensions[1] for v in vertices):
                raise ValueError(f"{path}: pulse {index} has an invalid vertex")
            if any(x not in (0, 1) for x in maxima + significant):
                raise ValueError(f"{path}: pulse {index} has a nonbinary maximum")
            pulses.append((vertices, maxima, significant, values, scalars))
        if stream.read().strip():
            raise ValueError(f"{path}: unexpected trailing content")
    return dimensions, bounds, pulses


def combine(folder: Path, name: str):
    """Reproduce CombinedPulse.java from its ts-<name>-<resolution>.txt files."""
    groups = {}
    reference_geometry = None
    for resolution, length in RESOLUTIONS.items():
        width_height, bounds, pulses = read_series(folder / f"ts-{name}-{resolution}.txt", length)
        geometry = (width_height, bounds)
        if reference_geometry is not None and geometry != reference_geometry:
            raise ValueError("Input resolutions have inconsistent grid geometry")
        reference_geometry = geometry
        for pulse in pulses:
            # The original computation writes the same vertex group for each resolution.
            key = frozenset(pulse[0])
            if resolution in groups.setdefault(key, {}):
                raise ValueError(f"Duplicate vertex group in {resolution}: {sorted(key)}")
            groups[key][resolution] = pulse
    (width, height), (west, south, east, north) = reference_geometry
    features = []
    for vertices, group in groups.items():
        if set(group) != set(RESOLUTIONS):
            raise ValueError(f"Missing resolution for vertices {sorted(vertices)}")
        resolutions = {}
        rank_squared = 0.0
        for name, length in RESOLUTIONS.items():
            _, maxima, significant, values, scalars = group[name]
            max_rank = sum(maxima) / length
            sig_rank = sum(significant) / length
            fn_rank = max(values)
            rank_squared += max_rank**2 + fn_rank**2 + sig_rank**2
            resolutions[name] = {"isMaxima": any(maxima), "maxRank": max_rank,
                                 "fnRank": fn_rank, "sigRank": sig_rank,
                                 "maxTime": maxima, "sigMaxTime": significant,
                                 "fn": values, "scalars": scalars}
        ordered = sorted(vertices)
        # Match the coordinate calculation in the original JSON exporter.
        positions = [[south + (v // width) * (north - south) / height,
                      west + (v % width) * (east - west) / width] for v in ordered]
        features.append({"rank": math.sqrt(rank_squared), "gridIndex": ordered,
                         "latLng": positions, "resolutions": resolutions})
    features.sort(key=lambda feature: (-feature["rank"], feature["gridIndex"]))
    return {"features": features}


def compare(actual, reference, tolerance=1e-8):
    actual_features = {tuple(sorted(f["gridIndex"])): f for f in actual["features"]}
    expected_features = {tuple(sorted(f["gridIndex"])): f for f in reference["features"]}
    errors = []
    if len(actual_features) != len(actual["features"]) or len(expected_features) != len(reference["features"]):
        errors.append("Duplicate vertex sets")
    if actual_features.keys() != expected_features.keys():
        errors.append(f"Vertex sets differ: {len(actual_features.keys() - expected_features.keys())} only in Python, "
                      f"{len(expected_features.keys() - actual_features.keys())} only in reference")
    max_error = 0.0
    comparisons = 0
    def check(a, b, label):
        nonlocal max_error, comparisons
        comparisons += 1
        diff = abs(a - b)
        max_error = max(max_error, diff)
        if not math.isfinite(diff) or diff > tolerance:
            errors.append(f"{label}: {a} != {b}")
    for key in actual_features.keys() & expected_features.keys():
        a, b = actual_features[key], expected_features[key]
        check(a["rank"], b["rank"], f"{key} rank")
        # Compare coordinates by grid vertex, not Java HashSet iteration order.
        for point_a, point_b in zip(a["latLng"], [dict(zip(b["gridIndex"], b["latLng"]))[v] for v in a["gridIndex"]]):
            for x, y in zip(point_a, point_b): check(x, y, f"{key} coordinates")
        for resolution in RESOLUTIONS:
            aa, bb = a["resolutions"][resolution], b["resolutions"][resolution]
            if aa["isMaxima"] != bb["isMaxima"]:
                errors.append(f"{key} {resolution} isMaxima differs")
            for field in ("maxRank", "fnRank", "sigRank"):
                check(aa[field], bb[field], f"{key} {resolution} {field}")
            for field in ("maxTime", "sigMaxTime", "fn", "scalars"):
                if len(aa[field]) != len(bb[field]):
                    errors.append(f"{key} {resolution} {field} length differs")
                    continue
                for x, y in zip(aa[field], bb[field]): check(x, y, f"{key} {resolution} {field}")
    return {"python_features": len(actual_features), "reference_features": len(expected_features),
            "numeric_comparisons": comparisons, "max_absolute_error": max_error,
            "tolerance": tolerance, "errors": errors}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Directory containing original ts-*.txt files")
    parser.add_argument("--name", default="flickr")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--reference", type=Path)
    args = parser.parse_args()
    result = combine(args.folder, args.name)
    args.output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    if args.reference:
        report = compare(result, json.loads(args.reference.read_text(encoding="utf-8")))
        print(json.dumps(report, indent=2))
        if report["errors"]: raise SystemExit(1)
    else:
        print(f"Wrote {len(result['features'])} pulses to {args.output}")


if __name__ == "__main__":
    main()
