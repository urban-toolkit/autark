"""Rebuild the independent PySAL fixture from the gallery's NYC taxi sample.

Run with esda 2.10.0, libpysal 4.15.1 and NumPy 2.5.5. This script is optional.
The checked-in JSON lets the browser suite run without Python.
"""
import csv
import json
from collections import defaultdict
from itertools import permutations
from pathlib import Path

import numpy as np
from esda import Moran
from libpysal.weights import W, lag_spatial

HERE = Path(__file__).parent
SEED = 73
DRAWS = 999
MASK = 2**32 - 1


def word(draw, stream):
    # Reproduce the agreed PCG3D stream coordinates in Python integer arithmetic.
    a, b, c = [(v * 1664525 + 1013904223) & MASK for v in (draw, stream, SEED)]
    a = (a + b * c) & MASK
    b = (b + a * c) & MASK
    c = (c + b * a) & MASK
    a, b, c = [v ^ (v >> 16) for v in (a, b, c)]
    return (a + b * c) & MASK


def assignment(n, stream):
    order = [0]
    draw = 0
    for i in range(1, n):
        bound = i + 1
        while True:
            value = word(draw, stream)
            draw += 1
            if value >= 2**32 % bound:
                break
        j = value % bound
        order.append(i)
        order[i], order[j] = order[j], order[i]
    return order


def test(values, graph, orders):
    # PySAL computes the observed statistic and standardizes the weights.
    w = W(graph, silence_warnings=True)
    y = np.array(values, dtype=np.float64)
    obs = Moran(y, w, transformation="r", permutations=0)
    # Use the exact same assignments for both implementations. Compute a
    # prespecified upper tail rather than relying on any package tail default.
    z = (y - y.mean())[orders].T
    simulated = (len(y) / w.s0) * (z * lag_spatial(w, z)).sum(axis=0) / (z * z).sum(axis=0)
    extreme = int(np.count_nonzero(simulated >= obs.I - 1e-6))
    return dict(n=len(y), edges=w.nonzero, islands=len(w.islands), moranI=float(obs.I),
                extreme=extreme, pValue=(1 + extreme) / (len(orders) + 1))


def taxi():
    grid = defaultdict(list)
    source = HERE.parents[2] / "gallery/public/data/manhattan-taxi-trips.csv"
    with source.open() as data:
        for r in csv.DictReader(data):
            if float(r["fare_usd"]) <= 0:
                continue
            x = (round(float(r["pickup_lon"]) * 100000) + 7402000) // 500
            y = (round(float(r["pickup_lat"]) * 100000) - 4070000) // 400
            grid[y, x].append([float(r["fare_usd"]), float(r["duration_sec"]) / 60])
    sites = sorted(p for p, trips in grid.items() if len(trips) >= 10)
    values = np.array([np.mean(grid[p], axis=0) for p in sites])
    orders = [assignment(len(sites), i) for i in range(DRAWS)]
    results = {}
    for k in (4, 8):
        graph = {i: [j for j, (v, u) in enumerate(sites)
                     if i != j and (x-u)**2 + (y-v)**2 <= k//4]
                 for i, (y, x) in enumerate(sites)}
        for column, label in enumerate(["fare", "minutes"]):
            results[label + str(k)] = test(values[:, column], graph, orders)
    return results


if __name__ == "__main__":
    chain = {0: [1], 1: [0, 2], 2: [1, 3], 3: [2]}
    orders = [assignment(4, i) for i in range(DRAWS)]
    # The exact upper-tail probability includes the observed arrangement once.
    exact = test([1, 2, 3, 4], chain, list(permutations(range(4))))
    result = dict(seed=SEED, permutations=DRAWS, firstOrder=assignment(10, 0),
                  uniform=[(word(i, 0) >> 8) / 2**24 for i in range(5)],
                  chain=test([1, 2, 3, 4], chain, orders),
                  exactChainProbability=exact["extreme"] / 24, taxi=taxi())
    Path(__file__).with_suffix(".json").write_text(json.dumps(result, indent=2) + "\n")
