# Urban Pulse

Browser-only case study in `usecases/src/urban-pulse/` inspired by Miranda et al., *Urban Pulse: Capturing the Rhythm of Cities* (IEEE TVCG, 2017).

## Capabilities (V1)

- **Two stacked WebGPU maps:** Compares **New York City** and **San Francisco** with `autk-map`'s `imagery` tile basemap (`TILE_SOURCES.osmLight`), hoverable, non-clickable pulse markers, and a fixed raster overlay layer per view.
- **Precomputed pulses & multi-resolution beats:** Loads precomputed pulse locations (`latLng` adapted from `[lat, lon]` to GeoJSON `[lon, lat]`), ranks, and all three periodic resolutions (`hour` = 24, `dayOfWeek` = 7 Monday-first, `month` = 12 January-first) with stable dataset-qualified IDs (`nyc:<id>`, `sf:<id>`).
- **On-demand Event Density heatmaps:** Recomputes nearby-event counts from raw timestamped CSV events via `AutkDb.buildHeatmap()` on a fixed workspace extent per city and updates each map's fixed raster layer in place with `AutkMap.updateRaster()`. Uses a shared fixed count scale and zero-transparent transfer function across both maps. Rapid bin changes coalesce to the newest request without caching older bins.
- **Rank Overview:** Built-in `AutkPlot` scatterplots (per-resolution L2 rank vs overall rank, colored by city). An overview brush restricts the similarity candidate pool, beat rows, and visible map markers. With no overview brush, all pulses are candidates; an active brush with zero hits produces no candidates. Similarity selection and hover never feed back into the overview or clear its brushes. Brush visuals persist through tab switches and responsive resizing.
- **Registered Beat Viewer:** App-local plot (`urban-pulse-beats`) registered via `registerPlot()`. Starts empty and shows only explicitly selected pulses, regardless of the monitor tab. Clearing result selection empties the beat viewer even if a map query is still active. Choose Function beats (normalized activity or optional raw values), Significant beats (binary high-persistence maxima), or Maxima beats (binary local maxima). Binary sequences use step lines. The aligned circle strip summarizes the three maximum states; clicking a beat updates the shared time bin on both maps.
- **Time filters:** Dots next to the time labels start inactive. Click to cycle Significant maximum → Local maximum only → Not a maximum → Off. Multiple filters combine with AND and apply after the pulse selection, without changing it or the heatmaps. Filters are separate per temporal resolution; missing data does not satisfy an active filter. Reset filters restores the selected pulse list. A single shared time header places one filter dot beneath each period, aligned with the beat rows; hourly periods use indices 1–24 and expose their clock times in accessible labels and tooltips.
- **Map-Driven Similarity Search:** Drawing or editing regions on a map defines the query references from the pulses inside them and opens Similarity Search. Regions combine within a city; either map can contribute references. Pulse marker clicks are disabled; use region selection tools to define the query. Clearing regions removes that city's references. When the last query reference is removed, similarity results and the selected beat list are cleared together. Otherwise map query changes do not select beats or replace result selection. The full-width plot uses distance on x and map reference pulse IDs on y; each candidate from either city appears on its nearest comparable reference's row. Query references are excluded from the candidate set but are also drawn as subtly outlined dots at distance zero on their own rows. Brush a region of the similarity scatterplot (or click a match) to narrow both beat rows and visible map markers to those results within the Rank Overview filter, without changing the map query or overview brush. An active similarity brush with zero hits shows no beats or markers; clearing it restores the overview results. With neither brush active, the beat list is empty and all map markers are visible. Changing the overview brush or map query discards any downstream similarity brush and restores the overview results. The shared Clear button explicitly clears both result selection and the overview filter. Query regions stay visible, but their source markers are not forced into the visible result set. Distances use aligned `maxTime`, `sigMaxTime`, and normalized `fn` sequences over common complete resolutions; changing the displayed beat type does not change the distance definition. Reference ties are resolved by stable pulse ID. With no map references, the axes remain visible without points. There are no pin controls in the beat viewer.

## Active data and provenance

The application loads a Flickr sample from `usecases/public/data/urban-pulse/flickr-paper-period/`: 20,000 photos each in New York City and San Francisco, captured between January 2012 and April 2014. The requested paper case-study period extends through July 2014, but no eligible photos from May through July 2014 were found in the [YFCC15M source](https://huggingface.co/datasets/mehdidc/yfcc15m). YFCC15M is filtered for English titles or descriptions and is not all Flickr photos or the paper's original data. Capture times without timezone information were interpreted in the respective city's IANA time zone.

Before sampling, 68,134 NYC photos at the exact coordinate 40.683166, -73.97375 were excluded because their concentration dominated the density field. The remaining population was sampled uniformly without replacement, separately per city: 20,000 out of 62,017 NYC photos and 20,000 out of 37,281 SF photos. Distribution comparisons in `flickr-paper-period/provenance.json` are relative to these filtered populations. Since 2014 includes only January through April, monthly aggregates cover different numbers of years. Each time bin retains its own simplified maxima and up to ten significant maxima. The local-maximum beats also include positive spatial peaks at pulse vertices in the unsimplified density mesh. See the dataset README for comparison with the released implementation. The earlier 2006 dataset remains in `flickr/`.

The default event-density overlay samples counts within 650 meters on a 128 × 128 grid and smooths them with a Gaussian standard deviation of 2.4 cells. Both maps use a muted amber-to-plum ramp on the same 0–100+ count scale, so colors remain comparable across cities and time bins.

## Synthetic test fixtures

The files directly under `usecases/public/data/urban-pulse/` remain deterministic synthetic fixtures generated by `usecases/scripts/generate-urban-pulse-fixtures.mjs` and are used by tests:

- `manifest.json`: dataset metadata, IANA time zones (`America/New_York`, `America/Los_Angeles`), fixed WGS84 bounds, coverage window (`2025-01-01` to `2025-12-31`), and shared heatmap grid/domain settings.
- `nyc-features.json` & `sf-features.json`: 8 synthetic pulses per city with overlapping numeric source IDs (`1..8`), three periodic resolutions, and matched urban rhythm profiles (e.g., Times Square ↔ Fisherman's Wharf, Central Park South ↔ Golden Gate Park East).
- `nyc-events.csv` & `sf-events.csv`: synthetic geotagged UTC timestamps matching the pulse rhythms. Hour `04:00` local time is intentionally empty in both cities (and `03:00` is empty in San Francisco) to exercise empty-bin raster updates.

## Run and verify

From the repository root:

```sh
make dev APP=usecases OPEN=/src/urban-pulse/main.html
```

Verification suite:

```sh
npm test -- usecases/test
./node_modules/.bin/tsc -p usecases/tsconfig.json --noEmit
./node_modules/.bin/eslint usecases
npm run build --workspace=usecases
npm run preview --workspace=usecases
# Native SVG interactions and time filters in Chrome:
node autk-plot/test/run-browser.mjs urban-pulse
```
