"""Summarize MAP16's local Sentinel-2 crop by zoom-14 XYZ tile for MAP18.

Run with NumPy and Rasterio after prepare-manhattan-sentinel.py.
Contains modified Copernicus Sentinel data 2024.
"""

import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import transform

DATA = Path(__file__).resolve().parents[1] / "public" / "data"
ZOOM = 14

with rasterio.open(DATA / "manhattan-sentinel.tif") as src:
    assert src.descriptions == ("B02", "B03", "B04", "B08")
    bands = src.read(masked=True)
    # Use the same valid 10 m pixels for all four bands, including at crop edges.
    rows, cols = np.nonzero(~np.ma.getmaskarray(bands).any(axis=0))
    east, north = src.xy(rows, cols, offset="center")
    x, y = transform(src.crs, "EPSG:3857", east, north)

half = np.pi * 6378137
step = 2 * half / 2**ZOOM
xs = np.floor((np.asarray(x) + half) / step).astype(int)
ys = np.floor((half - np.asarray(y)) / step).astype(int)
tiles = []
for i, j in sorted(set(zip(xs.tolist(), ys.tolist()))):
    inside = (xs == i) & (ys == j)
    sums = bands.data[:, rows[inside], cols[inside]].sum(axis=1)
    tiles.append(dict(z=ZOOM, x=i, y=j, count=int(inside.sum()), sums=sums.tolist()))

result = "[\n  " + ",\n  ".join(json.dumps(tile) for tile in tiles) + "\n]\n"
(DATA / "manhattan-sentinel-tiles.json").write_text(result)
