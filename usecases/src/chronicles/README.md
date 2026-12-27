# Urban Chronicles

Explore annual changes in land use, floor area, and assessed values with MapPLUTO. The dataset covers all five boroughs from 2011 through 2025, with one official release per year.

Open the case from the use-case catalog, or run `make dev APP=usecases OPEN=/src/chronicles/main.html`. The bundled package covers the city from the neighborhood overview down to individual lots.

- Use the **Borough** dropdown at the bottom of the map to choose a borough. Its neighborhoods drive the map colors, matrix, and trend selections. Other boroughs stay visible in gray. Use matrix row labels to drill down from borough to neighborhood, block, and lot. Select any earlier level in the drawer footer to jump directly to it.
- Turn on **Show lots** in the Borough bar to overlay parcel outlines across the selected borough or the open neighborhood. The outlines follow the map year and active lot filters. Borough outlines load neighborhood by neighborhood, with a progress indicator above the bar. The map keeps its current colors and selection level. Open a block to explore individual lot histories and colors.
- Select a tax lot to open the **Geometry** panel and see its historical footprints at a common scale and orientation. Footprints use the same lineage colors as the map and matrix in Lot lineage mode. Consecutive releases with the same footprints and parent IDs share one row. Click a footprint to select that lot on the map in the first year of its row, or keep the current year if it falls within that row. The selected footprint stays visible while selected, even if a lot filter excludes it.
- Select a row's dot to add or remove its line, or click a legend entry to remove that line. The selected dots use the same colors as their lines. Selections carry across matrix pages and are saved in the URL.
- Twist two fingers to rotate the map. Move both fingers up or down together to tilt it.
- Double-click a neighborhood or block on the map to drill down. Clicking a map feature selects its matrix cell for the current year and opens its page. Clicking a matrix cell selects the matching map feature and shows the cell's year. Hover a matrix row name or cell to highlight its map feature. Hover a map feature to highlight its row name and current-year cell on the visible matrix page. Focus a matrix cell to read its value and highlight its map feature.
- The map pans and zooms to fit the active borough or geographic level in the space beside the open drawers. Selecting a feature centers it in that space at the current zoom. Panning or zooming manually interrupts the transition. With reduced motion enabled, the camera moves directly to the new view.
- Select a year heading to change the map year. Use the triangles above the name and year columns to sort, and select the same triangle again to reverse the order. The drawer fits every year column and shows up to 15 rows per page. Use **Previous** or **Next** to move one page, or type a page number and press Enter to jump there. The map carries the shared color legend.
- Choose one **Measure** for the map, matrix, and line chart. **Matrix mode** sets the map and matrix to **Value** or **Change**. The line chart shows the other mode for the same measure. Choose **Previous** or a specific **Reference year** to set the baseline for whichever view shows changes. Each change is the annual value minus the reference value. The map and matrix share a continuous scale computed from all years. The borough view uses the neighborhoods that pass the filters. The neighborhood and block views use their full geographic scope. Values use the 2nd to 98th percentiles. Changes use symmetric limits at the 98th percentile of absolute nonzero changes and show zero at the midpoint. Values beyond the limits use the endpoint colors.
- At the lot level, choose **Lot age** in **Measure** to show years since a lot BBL first appears in the loaded MapPLUTO releases. The first recorded year has age zero. Missing observations stay blank. The Trends chart shows annual ages. The first available release is 2011, so the oldest lots may predate their first appearance.
- At the lot level, choose **Lot lineage** in **Measure**. The map and matrix use the same color for lots connected by inferred splits, merges, or continuations within a tax block. The matrix groups related lots across years and places earlier lots first within each lineage. Gray marks an observed lot without a link to another lot ID, while a lighter cell means there is no lot record for that year. Use a matrix dot to pin a lineage in the timeline. Follow lines between annual observations to trace inferred splits and merges. Hover to track an observation and its direct links across the views. Select a point to show its lot and year on the map. Geometry colors footprints by inferred parent and shows the predecessor outlines inside a highlighted merge footprint.
- The **Filters** drawer uses brushes to match lots in the selected map year. Neighborhood and block summaries stay visible if they contain at least one matching lot. When viewing individual lots, the map and matrix show matching lots, and the matrix retains their full histories. Filters carry through drill-down and back up within the borough. Retained locations keep their original values.
- Use **+ histogram** to see the distribution of one parcel attribute, such as land use code or lot area, or **+ scatterplot** to compare two numeric attributes. Both use the selected map year and the active borough, neighborhood, or block. Drag across histogram bars or draw a rectangle on a scatter plot. A scatter rectangle matches lots within both axis ranges. Large scatter plots show a reproducible sample of up to 4,000 lots. The filter evaluates every eligible lot.
- Scatter plots use symmetric logarithmic axes so zero values remain visible. If an axis extends to more than twice the 98th percentile of positive values, the initial view ends at that percentile, rounded up. Use the magnifier in the scatter plot header to switch between the focused and full ranges. Click an unselected part of the plot to clear the brush. Tooltips, brushes, and shared links use the original values.
- Select **Apply** to update the visible rows, shapes, and pinned trends. Brushed filters combine with AND by default. Use their IDs to write expressions such as `F1 AND (F2 OR NOT F3)`. Shared links restore the applied expressions and ranges.
- Numeric histograms use log-spaced bins from the 2nd to the 98th percentile of positive lot values, weighted by lot count. The narrower bins at the low end reveal detail in skewed distributions. Zero values and values outside that range have separate bars when present. Every bar can be brushed, including the tails.

The heat matrix is a registered D3 plot in `autk-plot`. Its transform sorts and pages locations, then creates a cell for each displayed location and year. Every cell retains its source feature index for linked hover and selection.

## Prepare the citywide dataset

Use Python 3.9–3.12 with wheels for the pinned dependencies. Run these commands from the repository root.

```sh
python3 -m venv usecases/.cache/urban-chronicles/venv
usecases/.cache/urban-chronicles/venv/bin/python -m pip install \
  -r usecases/scripts/urban_chronicles/requirements.txt
usecases/.cache/urban-chronicles/venv/bin/python \
  usecases/scripts/urban_chronicles/prepare.py --download
```

The script caches about 3.71 GB of ZIP archives and the original NTA GeoJSON under `usecases/.cache/urban-chronicles/source`. The extracted layers temporarily use another 14.74 GB. The script verifies the SHA-256 checksums and citywide row counts pinned in [sources.json](../../scripts/urban_chronicles/sources.json). If the city updates the NTA service, use the cached snapshot matching that hash or review and pin the new snapshot. Use `--source-dir` to supply cached sources, `--out` for a fresh output directory, and `--jobs` to process boroughs in parallel. The bundled copy lives in `usecases/public/data/chronicles`. When the full build is at the default output path, Vite serves it automatically for local development and preview.

To check the prepared data, run the validator with the same Python environment. It compares parcel counts in Parquet with the block histories and checks geometry references against the compressed shapes. To check the bundled copy instead, pass `usecases/public/data/chronicles` as the directory.

```sh
usecases/.cache/urban-chronicles/venv/bin/python \
  usecases/scripts/urban_chronicles/validate.py \
  usecases/.cache/urban-chronicles/citywide-2011-2025
```

For separate static hosting, build the app with `VITE_URBAN_CHRONICLES_DATA_URL` pointing to the directory containing `manifest.json`. Use CORS for a separate origin and serve Parquet with byte range support. Serve `.json.gz` files either as raw binary or with `Content-Encoding: gzip`. On a separate origin, expose `Content-Encoding` through CORS when using HTTP compression so the app can use the browser-decoded response.

## Data and interpretation

- GDAL through Pyogrio reads the official shapefiles. The 2011–2017 releases provide separate borough layers, and the 2018–2025 releases provide citywide layers. The pipeline validates BBLs against borough, block, and lot fields. Each annual observation retains its own attributes.
- Shapely compares each parcel to its stored reference in EPSG:2263. Reuse requires the 1 cm boundary tolerance, compatible topology and at least 99.9% area overlap. A missing year starts a new version. The browser receives deduplicated display shapes.
- Blocks are assigned to the 2010 NTA with the greatest overlap with their assembled lot footprint. The footprint uses the latest available shape for each BBL. A fixed assignment avoids changing which neighborhood a block contributes to between releases. Blocks outside those boundaries go into an explicit unassigned category. The display footprints close narrow seams within each block. Individual lot geometry uses the source footprints.
- DuckDB writes Zstandard Parquet organized by neighborhood, block, BBL, and release. The initial overview uses precomputed summaries. The browser reads the relevant neighborhood partitions on demand for filters and lot detail. At borough scale it queries the borough's partitions for the selected year. The map loads geometry shards on demand for the active neighborhood or block and reuses them when the year changes.
- The Geometry panel uses the existing parcel data for the active block. DuckDB links footprints in consecutive releases when their intersection covers at least 25% of the smaller footprint. Branches show inferred spatial continuity. The links do not establish a legal subdivision or merger, and the search is limited to the active tax block.
- Assessment values are nominal and follow the selected MapPLUTO snapshots. A year-over-year change describes the records in those editions.

The citywide build has **12,860,816 observations** and **887,468 geometry versions** across **195 neighborhood areas**. The bundled data totals **172.66 MB**. The start screen initializes DuckDB while requesting **685 kB** of study data for the manifest and citywide neighborhood boundaries. It loads parcel data and geometry on demand. The largest individual Parquet file is 1.10 MB, and the largest parcel geometry shard is 1.02 MB.

| Borough       | Annual observations | Detail data |
| ------------- | ------------------: | ----------: |
| Manhattan     |             638,382 |    11.23 MB |
| Bronx         |           1,343,659 |    18.82 MB |
| Brooklyn      |           4,150,445 |    50.51 MB |
| Queens        |           4,863,406 |    66.35 MB |
| Staten Island |           1,864,924 |    25.08 MB |

[NYC Planning MapPLUTO archive](https://www.nyc.gov/content/planning/pages/resources/datasets/mappluto-pluto-change) · [NYC Planning 2010 NTA metadata](https://s-media.nyc.gov/agencies/dcp/assets/files/pdf/data-tools/bytes/nynta2010_metadata.pdf) · [Urban Chronicles paper](https://arxiv.org/abs/2112.06122)
