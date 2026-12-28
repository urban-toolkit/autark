"""Build MAP16's four-band COG with Python, Rasterio and NumPy.

Run python3 gallery/scripts/prepare-manhattan-sentinel.py from the repository root.
Contains modified Copernicus Sentinel data 2024.
https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/S2A_18TWL_20240903_0_L2A
"""

from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window

ROOT = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/18/T/WL/2024/9/S2A_18TWL_20240903_0_L2A"
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "data" / "manhattan-sentinel.tif"
BANDS = ["B02", "B03", "B04", "B08"]
WINDOW = Window(8338, 8246, 768, 512)
TRANSFORM = rasterio.transform.from_origin(583360, 4517560, 10, 10)


def read_band(name):
    with rasterio.open(f"{ROOT}/{name}.tif") as src:
        if (src.crs.to_epsg() != 32618 or src.window_transform(WINDOW) != TRANSFORM
                or src.dtypes != ("uint16",) or src.nodata != 0):
            raise ValueError(f"Unexpected grid or encoding for {name}")
        return src.read(1, window=WINDOW)


with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
    data = np.stack([read_band(band) for band in BANDS])

# Retain the Earth Search digital numbers. Display limits apply only in the shader.
with rasterio.open(
    OUTPUT, "w", driver="COG", width=WINDOW.width, height=WINDOW.height,
    count=len(BANDS), dtype="uint16", crs="EPSG:32618", transform=TRANSFORM,
    nodata=0, blocksize=256, compress="DEFLATE", predictor=2, resampling="NEAREST",
) as dst:
    dst.write(data)
    dst.descriptions = tuple(BANDS)

with rasterio.open(OUTPUT) as result:
    np.testing.assert_array_equal(result.read(), data)
    print(result.bounds, result.descriptions, result.overviews(1))
