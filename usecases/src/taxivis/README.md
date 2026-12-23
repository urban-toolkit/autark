# TaxiVis in Autark

New York taxi trips from 2013, explored in the browser with [Autark](https://autarkjs.org/): a WebGPU map (`autk-map`), an
in-browser SQL database (`autk-db`, DuckDB) and charts (`autk-plot`). A reimagining of TaxiVis (Ferreira et al., TVCG 2013):
queries are neighborhoods, drawn regions, and arrows on the map. Each workspace has a time window shared by its queries.

## Running

From the Autark repository root:

    make dev APP=usecases OPEN=/src/taxivis/main.html
    npm run build -w usecases
    npm run fetch:taxivis -w usecases -- blizzard

The default January 1% sample is included. The optional command downloads the blizzard week. Run it without a dataset ID to download both larger datasets. Local Vite dev and preview serve those downloads from `usecases/.cache/taxivis/`. They stay outside the production artifact. A WebGPU browser is required. The app uses the Autark 5.0 workspace packages and the local autk-ui package. Production builds include the DuckDB workers and WebAssembly binaries.

Run the TaxiVis selection, SQL, undo, and link regression tests with:

    npx vitest run usecases/test/vitest/node/unit/taxivis-selection.test.ts

## Data

| Dataset (id) | File | Trips | Where |
| --- | --- | --- | --- |
| January 2013, 1% sample (`jan1`, the default) | `trips-2013-01-1pct.csv`, 17 MB | 144,897 | in git |
| January 2013, 10% sample (`jan`) | `trips-2013-01-10pct.csv`, 166 MB | 1,443,918 | [release `data-2013`](https://github.com/ctsilva/taxivis-autark/releases/tag/data-2013), `npm run fetch:taxivis -w usecases` |
| Blizzard week, Feb 4-10 2013, every trip (`blizzard`) | `trips-2013-02-04-week.csv`, 305 MB | 3,185,858 | the same release |

The preparation commands below use [the upstream scripts](https://github.com/ctsilva/taxivis-autark/tree/a5c6cf9c355dc1d61097e2401e6fe106317ee08a/scripts).

The neighborhoods, `datasets.json`, and the `*.meta.json` files are in
git. The 1% sample is a 10% Bernoulli sample (seed 42) of the 10% file, so its counts are scaled by 100 for the full-data
estimate. Everything else was prepared from the raw records, which you only need to rebuild the files:


    python3 -m venv .venv && .venv/bin/pip install duckdb
    .venv/bin/python scripts/prepare.py     # 10% sample of January 2013 -> usecases/public/data/taxivis/trips-2013-01-10pct.csv + .meta.json

`prepare.py` reads the 2013 FOIL trip records; by default the January file with trips and fares already joined, at
`~/data/FOIL2013/processed/2013_01_merged.csv` (`--src` to change it).

`usecases/public/data/taxivis/neighborhoods.geojson` is in git. It was converted from the original TaxiVis `data/neighborhoods.txt` with
`scripts/regions.py <neighborhoods.txt>`, which also repairs the 11 polygons that cross themselves.

The second dataset is every trip of one week, Mon Feb 4 to Sun Feb 10 2013, with the Feb 8-9 blizzard in the middle (3.19 million trips, 305 MB; the page needs a few GB of free memory to open it). It is built from the raw FOIL files, which `prepare.py` joins itself:

    .venv/bin/python scripts/prepare.py --trips ~/data/FOIL2013/Tripdata_2013/trip_data_2.csv \
      --fares ~/data/FOIL2013/Faredata_2013/trip_fare_2.csv --rate 1 --start 2013-02-04 --end 2013-02-11 \
      --out usecases/public/data/taxivis/trips-2013-02-04-week.csv

Pick it with the **Dataset** selector at the bottom center of the map. The choice is in the URL as `#data=blizzard`, and changing it restarts the page on that dataset. To add another dataset, prepare its CSV and list it in `usecases/public/data/taxivis/datasets.json` (label, title, metadata file, default time window).

The page loads one table, `trips`, one row per trip:

| Column | Type | Notes |
| --- | --- | --- |
| `id` | INTEGER | row number |
| `pickup_t`, `dropoff_t` | TIMESTAMP | New York wall clock, as in the source, no time zone |
| `px`, `py`, `dx`, `dy` | DOUBLE | pickup and dropoff lon/lat |
| `pu_nbhd`, `do_nbhd` | SMALLINT | neighborhood id (0 = none), found when the data is prepared |
| `duration`, `distance`, `fare`, `tip`, `passengers` | numeric | attributes for the histogram and scatter plot; fare per mile is computed from `fare` and `distance` (trips under 0.1 mile have none) |
| `dow`, `hour` | TINYINT | from `pickup_t`, for recurrent selection |

## Using it

Use **Selection** and **Plots** beside the workspace title to open or close their drawers independently. Both drawers open on the left. When both are open, Plots sits directly below Selection. The Selection drawer opens on **Filters**, which sets one time window and recurrence for every query. The **Queries** tab shows the matching trip count and query list. The Plots drawer shows the busiest neighborhoods when Neighborhoods mode is on. **Export CSV** sits next to the dataset picker at the bottom of the map.

Use the add-workspace icon in the bottom-right corner of the map to compare two analyses of the same dataset. The new workspace starts with the dataset's default time window, no queries, and camera linking off. Each workspace has its own queries, filters, plots, and CSV export. With two workspaces open, **Link maps** toggles camera synchronization. The switch icon appears on narrow screens. Use the X to close that workspace. The page URL restores both analyses and their camera settings.

| Do this | To get this |
| --- | --- |
| Hover or click a neighborhood (Pick tool) | Hover to see its name. Click to start a query, or click again to remove the neighborhood. |
| Polygon / Rectangle tool | Draw a region (click corners and double-click or Enter, or drag a rectangle): a new query |
| Arrow tool | Drag from inside one place (a neighborhood or a region you drew) to inside another: trips from the first to the second, as a new query |
| Hold Shift while doing any of these | Add to the active query instead of starting a new one (a union) |
| Undo in the map selection toolbar or Cmd/Ctrl-Z | Undo the active query’s last edit. An emptied query disappears. |
| Pickups / Dropoffs (beside the map display controls) | Show pickup locations, dropoff locations, or both for the matching trips. At least one stays on. |
| Click a query row | Make that query active. Its color identifies its region, arrow, and chart lines. |
| Match in region | Set the endpoints a drawn region or neighborhood query matches. With both checked, a trip matches if either endpoint is inside. Arrow direction sets the pickup and dropoff areas. |
| Duplicate | Copy a region query to compare different matching endpoints over the same area. |
| Show trips as: Auto / Dots / Heat map | Dots (up to 20,000 trips per query, a random sample above), or one density heat map (yellow to red) of the queries shown that way; Auto switches to the heat map above 20,000 trips |
| Show trips as: Neighborhoods | Color each neighborhood using the same continuous yellow-to-red scale as the heat map. Intensity increases with the square root of the endpoint count across queries. Hover a neighborhood for its count. When both trip ends fall in the same neighborhood, both contribute to its count. |
| Time series Y axis | Group matching trips by their pickup time. Show trips per hour or the hourly mean of a trip attribute. Hours with no attribute values leave gaps. |
| Histogram X axis | Choose a trip attribute and brush across bins to filter trips in the other plots and on the map. Click an unselected bin to clear the brush. |
| Scatter plot X and Y axes | Choose each attribute independently. Brush a rectangle to filter trips in the other plots and on the map. Click outside the rectangle inside the plot to clear it. |
| `Export CSV` | Download matching trips with the shared time filter, query attribute ranges, and both plot brushes applied. The CSV includes a `query` column and the neighborhood names and is capped at 250,000 trips. |
| Drag across the time series | Set the shared time window. Shading on the chart shows the selected window. |
| From / To, the arrows, the step | Set the window by hand, or slide it by a step |
| Weekday and hour cells (click or drag), presets | Within the time window, keep only the selected weekdays and hours for every query. The time series shades the retained slots. |
| `Esc` | Close a map comparison, cancel or leave the drawing tool, or close the focused or most recently opened drawer. When none of those is active, clear every query. |

Existing links use their saved workspace time for all queries. Comparison links still open their saved day or query comparison.

On the map, as in TaxiVis, dots are colored by trip end, **blue for pickups and orange for dropoffs**, whichever query they belong
to; a query's own color (green, purple, brown, ...) is its region, arrow and chart lines, and avoids blue and orange on purpose.

## How the app uses the selection abstractions

The selection model is Autark's. Four parts, and where each shows up:

| Part | In Autark | Used here |
| --- | --- | --- |
| **Region** | The native `autk-map` selection toolbar | `selectionDrawing` sends completed gestures to TaxiVis for query grouping and neighborhood lookup. Use Move or Delete in the toolbar to edit drawn regions and arrows. |
| **Selection** | `NamedSelection` (`autk-core`): places, flows, a name, a color, `change` events, undo | each `Query` in `sql.ts` holds one (`q.sel`); `selection.ts` only edits it (`addPlace`, `removePlace`, `addFlow`, `undo`) |
| **Resolver** | `TableLayout` and `selectionSql` (`autk-db`): a selection and a table's layout in, SQL out | `TRIPS` in `sql.ts` is the layout of the `trips` table; `regionSql(q)` is one call to `selectionSql` |
| **Consumers** | the map, the plots, `autk-db` read the selection | The map renders registered regions and arrows. `mapview.ts` highlights referenced neighborhoods, and the query color links the map and charts. |

Two details worth reading:

- **Change events drive the redraw.** `watch(q)` in `state.ts` listens to a selection's `change`, and any edit then calls
  `scheduleRefresh()`. It waits until the current action has finished, so removing an emptied query and editing its selection
  produce one refresh of the final state. Picking, drawing, undo and a query restored from the link all go through it.
- **A page can change how a region is written in SQL.** `selectionSql` writes a region inline by default. TaxiVis asks the same
  region many times (series, histogram, scatter), so `regionSql` passes a `region` option that points at a table of trip ids
  computed once (`ensureTables` in `engine.ts`).

## Files

| File | Role |
| --- | --- |
| `main.ts` | Startup, shared dataset, workspace management, and URL history |
| `analysis.ts` | Per-workspace map, controls, query refresh, and cleanup |
| `workspace.ts` | The autk-ui grid, floating map, panel, toolbar, and display controls |
| `config.ts` | Constants, colors, limits, basemaps: change a look here |
| `state.ts` | What the page remembers, including queries and their shared time filter |
| `engine.ts` | The SQL queries for the linked plots and the map |
| `mapview.ts` | Map layers: basemap, neighborhoods, regions, arrows, heat map, dots |
| `panels.ts` | Sidebar: query list, controls, legend, tools, the four charts |
| `timecard.ts` | The shared time window and recurrence controls |
| `selection.ts` | Making queries: edits a query's `NamedSelection` for picks, drawn regions, arrows, undo |
| `wire.ts` | Buttons and fields wired to the state |
| `link.ts` | Capture and restore an individual workspace’s analytical state |
| `sql.ts` | Queries -> SQL; the only code that knows the table's columns. A drawn polygon is tested against the trips once into a table of ids (`reg_*`) that every view then joins on |
| `urlstate.ts` | Encode and decode the analytical view. Versioned links carry the ordered query payload and restore legacy hashes with repeated query parameters. |
| `multiples.ts` | The small multiples: a 2D canvas per day or query, and the chart by hour of the day |
| `autkplot.ts` | The scatter plot, time series, and histogram. The app registers the time series and histogram with `registerPlot`. An overlay shades the time window and recurrence. |
| `proj.ts` | SQL projection of trip endpoints into the map workspace, with a fast path for EPSG:3395 |
| `../../scripts/fetch-taxivis-data.mjs` | Download optional datasets for local use |
| `../../test/vitest/node/unit/taxivis-selection.test.ts` | Selection actions, SQL filters, undo, and URL restoration |

## License

This case study adapts [Claudio Silva’s TaxiVis in Autark](https://github.com/ctsilva/taxivis-autark/tree/a5c6cf9c355dc1d61097e2401e6fe106317ee08a).

The code is under the [MIT License](LICENSE). The trip records are the NYC Taxi and Limousine Commission's 2013 data,
and `usecases/public/data/taxivis/neighborhoods.geojson` comes from the original [TaxiVis](https://github.com/vida-nyu/taxivis). The map uses the built-in `TILE_SOURCES.esriWorldLightGray` preset. Provider credits are shown on the map.
