# Use-case impact of session feature IDs

[Coordination index](../02-COORDINATION.md) · [Session identity](AUTK-ID.md) · [Migration scope](AUTK-ID.md#migration-scope)

## Step 4 results

Urban Pulse replaced six view-specific `IndexLookup` instances (two maps, three ranks and one similarity result) with one [PulseIndex](../../../usecases/src/urban-pulse/selection.ts). It reuses the city-keyed record lookup and keeps one reverse map for translating events into saved keys. A similarity selection used to pass through result positions, city keys and rank positions. The current path converts session IDs to city keys and back, eliminating both position conversions. Beat bins still resolve their own IDs to row metadata.

Compared with `572dc743`, Pulse removed 141 production TypeScript lines and added 109, a net reduction of 32. The three pilots together removed 156 and added 128. Relative to `e5c0a7b8`, immediately before the identity migration, Pulse shrank by 27 lines and the seven apps together added and removed 203 lines each. These counts use `git diff --numstat` under `usecases/src` and exclude tests and library code. The original prototype baseline `039baff1` also predates a six-line Chronicles decompression fix.

### Local measurements

The [Node benchmark](../../../usecases/test/pulse-identity-benchmark.mjs) uses the shipped 95 NYC and 95 SF pulses. It models the previous position adapters alongside the same six core indexes and compares them with the shared Pulse index. Each trial checks that the first 20 similarity results resolve to the expected hourly rank rows. Both configurations reuse parsed records. Setup includes construction of minimal feature objects, ID validation or allocation, and indexing. Heap measurements cover retained index structures only.

| Measurement | Previous model | Shared IDs |
| --- | ---: | ---: |
| Median retained JS heap per six-view set | 52,071 bytes | 23,943 bytes |
| Setup p50 / p95 | 156.1 / 170.2 µs | 93.0 / 105.9 µs |
| Translate 20 selected keys p50 / p95 | 0.337 / 0.452 µs | 0.238 / 0.264 µs |

Building a validated core index for the 190 reordered results took 15.4 µs at p50 and 16.1 µs at p95. Node 26.13.0 on Apple M4 Pro ran 10 warmups and 100 alternating paired samples, batching five setups, 500 translations and 100 validations per sample. Heap deltas use 10 alternating trials of 100 retained copies after forced garbage collection. The runner emits raw samples and the combined SHA-256 of the manifest and city files.

The [Chrome benchmark](../../../usecases/test/identity-updates.webgpu.ts) alternated the first and last pulse across three rank plots and the first and last location across pages of a reversed 32-row, two-year matrix. It checked the rendered highlights on every trial. After 10 warmups, 100 updates in Chrome 159.0.8154.59 at 756 × 469 took **16.6 / 17.4 ms** (Pulse p50 / p95) and **16.6 / 17.3 ms** (Chronicles). Timing ends at the next animation frame and includes the frame interval. These are local observations of the migrated apps. The Node comparison measures the identity operations separately.

### Reproduce the checks

Run from the repository root with built workspace packages and the local use-case datasets.

```sh
npx vitest run usecases/test
npm run test:browser -w usecases -- urban
node autk-compute/test/run-webgpu.mjs /usecases/test/niteroi-identity.webgpu.ts
node --expose-gc usecases/test/pulse-identity-benchmark.mjs
node autk-compute/test/run-webgpu.mjs /usecases/test/identity-updates.webgpu.ts
```

## Earlier prototype estimates

**Only Urban Pulse gets smaller in the proposed migration.** Sharing one session ID across its maps, rank rows and similarity results saves 50 lines. The other six apps add 17 lines in total, mostly to translate IDs into local array positions. Across seven apps that leaves **33 fewer lines out of 21,583 (0.15%)**.

The strongest reason to adopt `autkId` is to keep a selection attached to the right feature when views filter or reorder data. The line savings depend on removing existing lookups. Treat the figures below as measurements of two temporary TypeScript prototypes against `039baff1` before the field was renamed to `autkId` for 5.1.0. The prototypes ran on temporary copies.

## Two ways to migrate

| Model | Files changed | Lines removed | Lines added | Net lines | Final lines |
| --- | ---: | ---: | ---: | ---: | ---: |
| Keep existing app lookups and translate at map and plot boundaries | 13 | 57 | 79 | +22 | 21,605 |
| Also consolidate Urban Pulse's lookups | 18 | 160 | 127 | −33 | 21,550 |

The two models differ only in Urban Pulse. The first changes its map and plot code and adds five lines there. The second changes five more Pulse files to carry identity from the original record into each view. That saves 55 lines compared with the first model. Both assume the libraries handle ID resolution internally.

## Impact by app

The table uses the consolidated model. Negative changes mean fewer lines. The file column counts changed files out of all TypeScript files in each app.

| App | Files | Before | Removed | Added | Net | After |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Urban Pulse | 7 / 12 | 3,999 | 123 | 73 | −50 | 3,949 |
| Urban Chronicles | 3 / 11 | 4,311 | 13 | 20 | +7 | 4,318 |
| TaxiVis | 2 / 18 | 2,890 | 3 | 8 | +5 | 2,895 |
| Shadows | 1 / 26 | 4,886 | 4 | 6 | +2 | 4,888 |
| Niterói | 2 / 8 | 297 | 6 | 8 | +2 | 299 |
| Provenance | 1 / 17 | 3,099 | 2 | 3 | +1 | 3,100 |
| Urbane | 2 / 12 | 2,101 | 9 | 9 | 0 | 2,101 |
| **Total** | **18 / 104** | **21,583** | **160** | **127** | **−33** | **21,550** |

The migration touches 17.3% of app files and changes 287 lines counting additions and deletions. For comparisons limited to the five apps excluding Niterói and Provenance, the same model removes 152 lines and adds 116, saving 36 of 18,187 lines.

## Where Urban Pulse saves 50 lines

Suppose the New York map contains `[nyc:4, nyc:7]` and a similarity search returns `[nyc:7, sf:12]`. The first search result occupies position 0 in the plot and position 1 on the New York map. Plot lineage can trace the mark to result 0. It has no information about the original city map's order.

If `nyc:7` has session ID 43, both constructors carry 43 into their features. The plot emits 43, the New York map resolves it locally, and the San Francisco map ignores it. The app keeps the city-qualified key for search state and saved links. Loading each independently constructed view without propagating 43 would allocate unrelated IDs and lose the link.

| Pulse file | Removed | Added | Change |
| --- | ---: | ---: | --- |
| [selection.ts](../../../usecases/src/urban-pulse/selection.ts#L10) | 50 | 2 | Remove `IndexLookup` and copy the pulse ID into rank features. |
| [plot.ts](../../../usecases/src/urban-pulse/plot.ts) | 39 | 25 | Drop separate rank and similarity lookups. Resolve beat-row metadata by position and restore brushes using IDs. |
| [app.ts](../../../usecases/src/urban-pulse/app.ts#L154) | 15 | 25 | Reuse the domain-keyed record map and add one reverse map from session ID to city-qualified key. |
| [map.ts](../../../usecases/src/urban-pulse/map.ts) | 15 | 14 | Use session IDs for visibility and hover. |
| [similarity.ts](../../../usecases/src/urban-pulse/similarity.ts#L152) | 4 | 2 | Copy each match's session ID into its result feature. |
| [data.ts](../../../usecases/src/urban-pulse/data.ts) | 0 | 4 | Allocate once per parsed pulse and carry the ID into map GeoJSON. |
| [ui.ts](../../../usecases/src/urban-pulse/ui.ts) | 0 | 1 | Give plots access to the shared conversion methods. |

This reuse applies to one feature per pulse in each collection. If several beat bins represent the same pulse, each bin needs its own identity and a link to the parent pulse. The model leaves that relationship in place.

## Why the other apps still need conversions

| App and affected files | Work that remains | Runtime check |
| --- | --- | --- |
| Niterói · [map](../../../usecases/src/niteroi/map.ts), [plot](../../../usecases/src/niteroi/plot.ts#L37) | Resolve selected road IDs before reading the road array for a time series. | Pick a road after DB and compute processing and verify the chart shows that road. |
| Provenance · [map](../../../usecases/src/provenance/map.ts) | Forward typed IDs. Keep plot transform lineage for marks with multiple source rows. | Select an aggregate and verify its contributors and [selection shares](../../../usecases/src/provenance/app.ts#L156). |
| Shadows · [map](../../../usecases/src/shadows/map.ts#L139) | Resolve picks and highlights. Preserve building source IDs across scenario edits. | Edit a scenario and verify a surviving building stays selected and a deleted one clears. |
| TaxiVis · [mapview](../../../usecases/src/taxivis/mapview.ts#L69), [wire](../../../usecases/src/taxivis/wire.ts#L34) | Translate picks, tooltips and hidden rows. Neighborhood codes still join SQL results and separately loaded geometry. | Reorder neighborhoods and verify counts, tooltip and filter agree. |
| Urban Chronicles · [map](../../../usecases/src/urban-chronicles/map.ts#L124), [matrix](../../../usecases/src/urban-chronicles/matrix.ts#L153), [lot filters](../../../usecases/src/urban-chronicles/lot-filter-plots.ts#L291) | Keep the observation year, parcel lineage and bin positions. Brush contiguity depends on position. | Sort the matrix, change year and restore a brush with nonconsecutive IDs. |
| Urbane · [map](../../../usecases/src/urbane/src/map.ts#L134), [plot](../../../usecases/src/urbane/src/plot.ts#L98) | Convert at view boundaries while keeping existing positional app state. Building subsets and road segments still need their source relationships. | Test a reordered subset, the first site feature and clearing a highlight. |

## Measurement and limits

- **Scope.** Count TypeScript under the seven app directories in [the use-case project](../../../usecases/tsconfig.json), including generated Provenance templates. Exclude shared helpers, pages outside those directories, HTML, CSS, tests, scripts and library code. The [30-file review list](AUTK-ID.md#migration-scope) comes from a broader keyword scan. A forwarding handler can stay unchanged, while a feature constructor can require edits without mentioning selection.
- **Counting.** Use physical lines after trimming trailing whitespace, following the [app study](../../../usecases/scripts/study-paper-apps.mjs#L91). Compare temporary before and after files with `git diff --no-index --numstat`. Counting only lines where a TypeScript token starts gives 24 fewer lines in the consolidated model and 22 more in the first model.
- **API used for sizing.** The prototypes used a branded numeric `AutkId`, a core allocator and view methods `idsAt`, `positionsOf` and `indexOfId`. The [agreed API](AUTK-ID.md#shared-featureindex) exposes one core `FeatureIndex` through `getFeatureIndex()`, with `indexOf()` for individual lookups. Apps retain their own data for feature access. Remeasure the migration with this API before using the line counts as release results.
- **Type checks.** Current sources passed with current declarations. Substituting draft declarations in memory produced 31 TypeScript diagnostics across 13 files before migration. Both prototypes passed with the draft declarations. A numeric ID still works as an array subscript in TypeScript, so a clean type check cannot prove correct feature selection.
- **Remaining cost.** The figures exclude the shared implementation, packaging, migration documentation and test rewrites. Pulse's [selection tests](../../../usecases/test/urban-pulse/urban-pulse-selection.test.ts), [search interaction tests](../../../usecases/test/urban-pulse/urban-pulse-search-interactions.test.ts) and [browser brush pipeline](../../../usecases/test/browser/urban-pulse-brush-pipeline.browser.ts) were subsequently migrated in step 4. The measurements above cover the three pilots.

## Original pilot proposal

Pilot **Urban Pulse and Urban Chronicles** together. Pulse tests whether shared IDs remove repeated lookups. Chronicles tests whether the API keeps positional work manageable. Use IDs larger than the collection length, reorder and filter each view independently, and include a feature with no renderable geometry. In Pulse, verify cross-city selection, an active empty brush and a saved search reopened in a fresh session. Repeat the line counts and [benchmark checks](../08-BENCHMARKS.md#a-concrete-first-experiment) against the working implementation before treating these figures as release results.
