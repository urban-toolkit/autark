# Urban Pulse

Browser-only case study in `usecases/src/pulse/` inspired by Miranda et al., *Urban Pulse: Capturing the Rhythm of Cities* (IEEE TVCG, 2017).

Each city uses the integrated selection toolbar. A single live legend serves both maps. The [workspace](layout.ts) places a full-width title bar above the maps and inspector. Use the divider's chevron to collapse Pulse Monitor and Pulse Beats together. Tap **Inspector** to reopen them. A new map query opens the inspector to Similarity Search.

## Capabilities (V1)

- **Comparison workspace.** On desktop the maps and inspector start with a 60/40 split. Drag the divider or focus it and use the arrow keys to adjust the split. Below 1,121 pixels the inspector starts collapsed below the maps. It snaps to 40% and 80% of the available height, subject to minimum sizes. Each layout remembers its own position. Where space allows, short landscape views place the two cities side by side.
- **Two WebGPU maps.** Compares **New York City** and **San Francisco** with `autk-map`'s `imagery` tile basemap (`TILE_SOURCES.osmLight`), hoverable, non-clickable pulse markers, and a fixed raster overlay layer per view.
- **Precomputed pulses & multi-resolution beats:** Loads precomputed pulse locations (`latLng` adapted from `[lat, lon]` to GeoJSON `[lon, lat]`), ranks, and all three periodic resolutions (`hour` = 24, `dayOfWeek` = 7 Monday-first, `month` = 12 January-first) with stable dataset-qualified IDs (`nyc:<id>`, `sf:<id>`).
- **On-demand Event Density heatmaps:** Recomputes nearby-event counts from raw timestamped CSV events via `AutkDb.buildHeatmap()` on a fixed workspace extent per city and updates each map's fixed raster layer in place with `AutkMap.updateRaster()`. Uses a shared fixed count scale and zero-transparent transfer function across both maps. On desktop the shared scale floats in the lower-right corner of the San Francisco map. On smaller screens, open **Map legend** between the maps and the inspector. Both layouts keep the scale available when the inspector is collapsed. Rapid bin changes coalesce to the newest request without caching older bins.
- **Rank Overview:** Built-in `AutkPlot` scatterplots (per-resolution L2 rank vs overall rank, colored by city). An overview brush restricts the similarity candidate pool, beat rows, and visible map markers. With no overview brush, all pulses are candidates; an active brush with zero hits produces no candidates. Similarity selection and hover never feed back into the overview or clear its brushes. Brush visuals persist through tab switches and responsive resizing.
- **Registered Beat Viewer:** App-local plot (`urban-pulse-beats`) registered via `registerPlot()`. Starts empty and shows only explicitly selected pulses, regardless of the monitor tab. Clearing result selection empties the beat viewer even if a map query is still active. Choose Function beats (normalized activity or optional raw values), Significant beats (binary high-persistence maxima), or Maxima beats (binary local maxima). Binary sequences use step lines. The aligned circle strip summarizes the three maximum states. Click a time label or a beat to update the active bin and both density maps without changing the monitor's rank or similarity results. The shared Hour, Day, and Month controls sit above the monitor panels. Switching resolution selects the corresponding default label: 12, Thu, or Jun.
- **Beat sorting:** Overall rank orders pulses by their precomputed prominence score, independently of the map query. Similarity groups rows by map reference and sorts within each group by rhythm distance. Use the Similarity Search city dropdown to filter matches by city. Similarity sorting requires a map reference; clearing the last one restores Overall rank.
- **Time filters:** Dots next to the time labels start inactive. Click to cycle Significant maximum → Local maximum only → Not a maximum → Off. Multiple filters combine with AND and apply after the pulse selection, without changing it or the heatmaps. Filters are separate per temporal resolution; missing data does not satisfy an active filter. The reset icon beside Time filters clears the current resolution's filters and restores the selected pulse list. The shared header aligns each clickable time label and its separate filter dot with the beat rows. Hourly labels use indices 1–24 and expose clock times in accessible labels and tooltips.
- **Map-Driven Similarity Search:** Drawing or editing regions on a map defines the query references from the pulses inside them and opens Similarity Search. Regions combine within a city; either map can contribute references. Pulse marker clicks are disabled; use region selection tools to define the query. Clearing regions removes that city's references. When the last query reference is removed, similarity results and the selected beat list are cleared together. Otherwise map query changes do not select beats or replace result selection. The full-width plot uses distance on x and map reference pulse IDs on y; each candidate from either city appears on its nearest comparable reference's row. Query references are excluded from the candidate set but are also drawn as subtly outlined dots at distance zero on their own rows. Brush a region of the similarity scatterplot (or click a match) to narrow both beat rows and visible map markers to those results within the Rank Overview filter, without changing the map query or overview brush. An active similarity brush with zero hits shows no beats or markers; clearing it restores the overview results. With neither brush active, the beat list is empty and all map markers are visible. Changing the overview brush or map query discards any downstream similarity brush and restores the overview results. The shared Clear button explicitly clears both result selection and the overview filter. Query regions stay visible, but their source markers are not forced into the visible result set. Distances use aligned `maxTime`, `sigMaxTime`, and normalized `fn` sequences over common complete resolutions; changing the displayed beat type does not change the distance definition. Reference ties are resolved by stable pulse ID. With no map references, the axes remain visible without points. There are no pin controls in the beat viewer.

## How Pulse uses Autark UI

[The page](main.html) uses the public grid, panel, bar, tab, and feedback styles. [The UI controller](ui.ts) binds the existing tabs with `bindTabs()` so changing views preserves each plot and brush. It builds the beat selectors and checkbox from URL-backed choices. Selecting a different candidate city clears the downstream similarity filter in the same history entry. Pulse owns that rule.

Each city has an independent progress banner and retry action. The directory creates one `rowAction()` per pulse and updates its pressed state in place. The shared grid keeps both maps mounted. Plots resize with their hosts. [Local styles](main.css) define city colors, plot arrangement, and time controls aligned with the beat marks. At narrow widths, the rank plots stack inside the scrolling monitor and the 24 hour labels alternate between two rows.

## Original Urban Pulse Flickr data

Development and production builds both use the original Urban Pulse Flickr dataset in `usecases/public/data/pulse/`: 496,675 New York City events and 406,802 San Francisco events from 2010–2014, with 95 recomputed pulses in each city. The import uses UTC bins and the original project's published bounds. It keeps every event inside those bounds, including repeated coordinates. `provenance.json` records input hashes, coverage, event counts, and pulse counts.

To regenerate the data with the [Python/TTK environment](../../scripts/urban_pulse_python/README.md), run from the repository root:

```sh
python usecases/scripts/urban_pulse_python/import_original_flickr.py /path/to/flickr_nyc.csv /path/to/flickr_sf.csv
```

The importer writes to a new staging directory at `usecases/.cache/urban-pulse-original/`. After verification, replace the files in `usecases/public/data/pulse/` with the generated output.

The event-density overlay counts events within 650 projected workspace units on a 128 × 128 grid and smooths the counts with a Gaussian standard deviation of 2.4 cells. Both maps use a muted amber-to-plum ramp on the same 0–2,500+ count scale.

## Synthetic test fixtures

`usecases/test/fixtures/pulse/` holds deterministic synthetic data generated by `usecases/scripts/generate-urban-pulse-fixtures.mjs`. These fixtures are used only by tests and are not served by the application:

- `manifest.json`: dataset metadata, IANA time zones (`America/New_York`, `America/Los_Angeles`), fixed WGS84 bounds, coverage window (`2025-01-01` to `2025-12-31`), and shared heatmap grid/domain settings.
- `nyc-features.json` & `sf-features.json`: 8 synthetic pulses per city with overlapping numeric source IDs (`1..8`), three periodic resolutions, and matched urban rhythm profiles (e.g., Times Square ↔ Fisherman's Wharf, Central Park South ↔ Golden Gate Park East).
- `nyc-events.csv` & `sf-events.csv`: synthetic geotagged UTC timestamps matching the pulse rhythms. Hour `04:00` local time is intentionally empty in both cities (and `03:00` is empty in San Francisco) to exercise empty-bin raster updates.

## Run and verify

From the repository root:

```sh
make dev APP=usecases OPEN=/src/pulse/main.html
```

Verification suite:

```sh
npm test -- usecases/test
./node_modules/.bin/tsc -p usecases/tsconfig.json --noEmit
./node_modules/.bin/eslint usecases
npm run build --workspace=usecases
npm run preview --workspace=usecases
# Native SVG interactions and time filters in Chrome:
npm run test:browser --workspace=usecases -- urban-pulse
```
