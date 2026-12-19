# G. Application integration and validation

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Existing evidence](ANALYTICAL-INVENTORY.md#existing-evidence-and-remaining-checks) · [Expected results](PRIORITIES-AND-OWNERSHIP.md)

**All five pilots are complete on `feat/analytical-integration`.** The results below document where the applications adopted shared APIs and where they retained specialized behavior. Release review remains separate.

## Integration order and scope

| Pilot | Existing path and gap | Proposed consumer edit | Acceptance |
| --- | --- | --- | --- |
| 1. Urban Chronicles — complete | [Editor](../../../usecases/src/urban-chronicles/lot-filter-model.ts) previously generated SQL itself. | Preserve the grammar and saved cards. Parse with Core and compile in [Parquet queries](../../../usecases/src/urban-chronicles/data.ts). | Retained A, C, F and block 7 with area 10,500. An unsampled qualifying lot selects its parent. |
| 2. TaxiVis — complete | [Trip SQL](../../../usecases/src/taxivis/sql.ts) and [request snapshots](../../../usecases/src/taxivis/engine.ts) | Direct numeric ranges and brush axes use Core and DB. Derived values, time, spatial selection and histogram bins remain local. | Preserved all four populations, endpoint counts, focused CSV membership and cleared state. |
| 3. Urbane — complete | [Startup](../../../usecases/src/urbane/app.ts) segments roads and joins sky exposure. | Keep full replacement for changed geometry. Apply weighted scores to fixed populations by session ID. | A building matched twice appears once. Two score updates preserve geometry, unrelated properties and IDs. |
| 4. Urban Pulse — complete | [Event bins](../../../usecases/src/urban-pulse/heatmap.ts) and [pulse brushes](../../../usecases/src/urban-pulse/app.ts) operate on different populations. | Share brush restoration and route startup through the existing per-city queue. | Verified hour boundaries, city isolation, active empty and cleared brushes, restored keys, history and stale reads. |
| 5. Shadows — complete | [Scenario edits](../../../usecases/src/shadows/engine/scenarios.ts) use source IDs and [metrics](../../../usecases/src/shadows/engine/metrics.ts) use masked rasters. | Keep structural changes local. Share a single commit path and require paired observations for scenario comparisons. | Baseline unchanged after draft cancellation. Accumulated 30, 31, 60, 61 minutes produce three cells above 30 and one above 60. Display changes preserve raw metrics. |

## Urban Chronicles results

The application owns the allowed fields, safe integer histogram bounds, fractional scatter bounds, Boolean precedence and editor messages. `plotFilterPredicate` returns a validated Core predicate or `null` for a cleared filter. The DB adapter binds only fields accepted by the editor. It handles both location and geometry queries. Year, block, neighborhood, scatter sampling and parent aggregation stay local. There are no new package exports.

The adapter and schema add some application code. The benefit is one expression that can run in memory and in DuckDB. Chronicles no longer emits SQL strings for each operator, quotes categories itself or implements missing-value handling with its own SQL wrappers. The `false-at-leaf` policy preserves a missing land use under negation. Pairwise negations cancel before Core validation. The editor retains its 512-token limit. Core also limits tree depth to 64 and total literals to one million. Exceptionally deep saved expressions can therefore fail validation. A category containing a NUL character is rejected before applying it.

- [Query tests](../../../usecases/test/urban-chronicles-query.test.ts) ran against the original SQL first. The six-lot case retains A, C and F in both JS and DuckDB. Block 7 contains 10,500 square feet in total and 2,500 among qualifying lots. A quoted category outside the 4,000 sampled marks still identifies its parent among 4,001 lots.
- [Model tests](../../../usecases/test/urban-chronicles-lot-filters.test.ts) cover expression precedence, category text, fractional boundaries, empty filters, invalid input and saved cards. The [browser scenario](../../../usecases/test/browser/urban-chronicles-filters.browser.ts) restores a saved expression, rejects an unknown ID without applying anything and accepts the corrected expression.
- Three reference SQL expressions exercised all nine supported fields across the 21,269 records in `BK09/lots.parquet`. Each comparison found zero differing rows.

### Local query measurements

Run `BENCH_CHRONICLES=1 node_modules/.bin/vitest run usecases/test/urban-chronicles-query.test.ts --reporter=verbose` after building. The test prints both DuckDB plans. One local Node 26.13 DuckDB-Wasm run used the registered BK09 file, two warm-ups and 20 timed queries per implementation in alternating order. Times cover the distinct-block query with SQL already compiled. The scan column reports rows emitted by the Parquet scan before any separate filter step.

| Expression | Previous / shared median ms | Previous / shared scan rows | Matching lots |
|---|---:|---:|---:|
| Area and excluded land use | 1.18 / 1.50 | 11,562 / 21,125 | 11,562 |
| Negated rectangle or categories | 2.03 / 2.15 | 21,269 / 21,269 | 19,331 |
| Three integer ranges | 1.52 / 1.92 | 15,435 / 21,269 | 15,435 |

The shared SQL took longer in these runs. DuckDB applied some conditions after the scan on the first and third queries. Keep the typed checks and evaluate larger partitions before optimizing. These measurements exclude remote access, rendering and end-to-end interaction latency.

## TaxiVis results

The [range adapter](../../../usecases/src/taxivis/sql.ts) applies the same inclusive bounds to query ranges and scatter brushes. Distance, fare, tip and passengers are physical columns. Core checks bounds and DB compiles those columns with `nulls: 'sql'`. A missing value remains unknown under negation. Duration in minutes, fractional pickup hour and fare per mile use TaxiVis expressions in display units. Each axis is independent, so a rectangle can mix a direct column and a computed value.

The migration adds 13 net lines of production code and no library API. It replaces separate range and brush formatting with one adapter. The application still owns the list of physical columns, half-open time windows, recurrence, endpoint direction, sample limits, axis clipping and histogram overflow. The [engine](../../../usecases/src/taxivis/engine.ts) retains its existing view-specific clauses.

The [DuckDB tests](../../../usecases/test/taxivis-filters.test.ts) ran first against the original SQL. They capture the clauses passed to the real query builders and execute them before sampling. The five-trip fixture produces the following results.

| Population | Trips | Additional check |
|---|---|---|
| Series | A, B, E | Two at 09:00 and one at the excluded time-window end of 10:00 |
| Histogram | A, C, E | One in bin 10 and two in bin 39 |
| Scatter | A, D, E | D remains visible outside the rectangle |
| Focused map and CSV | A, E | Two pickups and two dropoffs for two trips |
| Both brushes cleared | A, C, D, E | Four dropoffs with the time restriction intact |

Nonfinite bounds and reversed ranges now fail before the engine reads any rows. A subsequent valid request succeeds. Existing [selection tests](../../../usecases/test/taxivis-selection.test.ts) cover saved links, spatial selection and cache behavior. [Workspace browser tests](../../../usecases/test/browser/taxivis-workspace.browser.ts) cover comparisons, drawers and endpoint controls.

### TaxiVis query measurements

Run `BENCH_TAXIVIS=1 node_modules/.bin/vitest run usecases/test/taxivis-filters.test.ts --reporter=verbose`. The [benchmark helper](../../../usecases/test/compare-queries.ts) prints both plans, warms up twice and alternates 20 measured queries per implementation. One local Node 26.13 DuckDB-Wasm run used the 144,897-row January 2013 sample loaded into memory. All three comparisons found zero differing rows, including SQL nulls.

| Condition | Matches | Previous / shared median count query ms |
|---|---:|---:|
| Fare and passengers | 51,507 | 0.67 / 1.88 |
| Distance and tip rectangle | 35,804 | 0.70 / 2.09 |
| Duration and fare rectangle | 66,502 | 0.80 / 1.75 |

Each plan scanned the table once. The previous plans filtered inside the scan. The shared plans passed all 144,897 rows to a separate filter. Retain strict validation for now and measure larger datasets before extending the migration. These timings exclude CSV loading, predicate construction, cache hits and drawing.

## Urbane results

**Weight changes remain in memory.** A different weight can affect every building or neighborhood. [Scoring](../../../usecases/src/urbane/compute.ts) still runs on the full active population. Temporary GPU inputs previously modified the live collection before the operation succeeded. The calculation now prepares separate inputs and returns only `compute.score` plus the existing sky exposure aliases. The [application](../../../usecases/src/urbane/app.ts) no longer needs a defensive copy when changing dimensions.

- When the output IDs match the input order, the application copies only features whose score changed and retains their geometry. A repeated calculation with identical scores reuses the prepared snapshot.
- Reordered results go through `scoreEdits` and Core `applyCollectionChanges`. Missing, duplicate, unknown and nonfinite results fail before publication. [Unit tests](../../../usecases/test/urbane/urbane-csv-score.test.ts) also cover a GPU failure and a preexisting property named `scoreInputs`.
- [Chrome WebGPU](../../../usecases/test/browser/urbane-scoring.browser.ts) produced scores 0.25 and 0.75, then 0.5 and 0.5 after reweighting. The prior snapshot remained intact. Applying reversed score edits to that snapshot produced the same result. The app still owns redraws and selection restoration.
- [DuckDB tests](../../../usecases/test/urbane/urbane-drilldown.test.ts) explicitly applied two score batches to a disposable active-building table. Each saved layer equaled the Core preview, including geometry, IDs, building parts and spatial joins. The source buildings stayed unchanged. This exercise adds no automatic writes or new save controls.
- The [building query](../../../usecases/src/urbane/data.ts) keeps `EXISTS` over nested matches. An empty list now returns no buildings. Chelsea and Hell's Kitchen together select a shared building once. Road segmentation changes geometry and membership, so startup still replaces the road layer before joining sky exposure. [Sky comparisons](../../../usecases/test/urbane/urbane-sky-impact.webgpu.ts) and [highlight pixel checks](../../../usecases/test/urbane/urbane-road-highlight.webgpu.ts) passed with the expected application layers mounted.

### Score update cost

The adapter adds 45 net production lines across Urbane. It moves snapshot isolation into the scoring function and validates result identity. It adds CPU work without changing GPU dispatch size. On one Node 26.13 macOS arm64 run, the [Core microbenchmark](../../../examples/analytical-workflows/benchmark-changes.mjs) took 33.89 ms for 20,000 validated edits and 2.57 ms for a trusted full rebuild of the same 20,000 synthetic points. Each method had one warm-up and five measured runs. This motivated the direct path for aligned results. The benchmark excludes the Urbane UI, GPU dispatch and readback.

## Urban Pulse results

**Brushes.** The existing `PulseIndex` translates session IDs to dataset-qualified keys. Rank and similarity restoration now use [one rule](../../../usecases/src/urban-pulse/selection.ts) against their respective populations. An explicit empty brush keeps the filter active. A partly stale link keeps surviving keys. When every saved key is gone, the filter clears. The [Chrome test](../../../usecases/test/browser/urban-pulse-brush-pipeline.browser.ts) reorders pulses, assigns fresh IDs and restores history without adding entries. Pulse still owns the intersection, references, city scope and similarity ranking.

**Event bins.** Pulse selects a trusted time column and validates the bin before issuing SQL. A single equality on raw events does not need a shared predicate adapter. The [DuckDB fixture](../../../usecases/test/urban-pulse/urban-pulse-heatmap-db.test.ts) produced counts and unsmoothed raster peaks of 2, 0 and 1 for local hours 0, 12 and 23. The second city had one event at noon and a different extent. Hour 24 produced no DB calls. The old workspace naming collapsed `city-a` and `city_a` into the same schema. The new encoding also distinguishes `NYC` from `nyc` while preserving existing lowercase workspace names.

**Delayed reads.** Startup previously bypassed the per-city queue. Startup and later changes now share one running read and one replaceable pending bin per city. A pending request already identifies an obsolete read, so adding a second guard in UI would duplicate that state. The DB still serializes workspace changes. [Regression tests](../../../usecases/test/urban-pulse/urban-pulse-heatmap.test.ts) cover changing bins during startup, closing while a read is pending, ignoring an obsolete failure and retrying a failed build. These are correctness checks. No latency improvement was measured.

## Shadows results

**Scenario state.** Adding, demolishing or replacing a building can change membership, footprint or building parts. Group D property edits assume a fixed population. [Shadows](../../../usecases/src/shadows/app.ts) continues to replay source-keyed edits against the immutable baseline. Canceling a drawing or rejecting invalid geometry leaves the committed comparison intact. A successful edit, reset or restore now follows the same path to replace geometry and discard derived results. A new edit previously left the old impact raster and metrics available. Changing the region also invalidates the masked comparison.

**Comparison area.** Previously, a cell missing from just one scene could contribute to net area even though it had no signed delta. Both sides now use the same finite measurements inside the region. Standalone ROI statistics are unchanged. The [boundary fixture](../../../usecases/test/shadows/shadow-profiler-scenarios.test.ts) checks gross and continuous modes. With 10 m² per cell and deltas of 30, 31, 60 and 61 minutes, 30 m² exceeds 30 minutes and 10 m² exceeds 60 minutes. The missing and outside cells contribute nothing. Visual cutoffs preserve the raw values.

**Verification.** The [Chrome scenario](../../../usecases/test/browser/shadows-scenarios.browser.ts) uses the real UI with a simulated map and comparison. It checks that canceling a draw preserves the URL and metrics, committing clears the impact flag and metrics, and resetting restores the baseline. [App tests](../../../usecases/test/shadows/shadow-profiler-app.test.ts) also cover reset during computation. The separate [Chicago WebGPU check](../../../usecases/test/shadows/shadow-profiler-area.webgpu.ts) reported 0 disagreements among 128 ground samples and 14 among 128 surface samples against its reference. The sample comparison does not establish surface accuracy. Shader and attribution algorithms were unchanged.

## Evidence for each migration

Record the previous and proposed code paths, the duplicated rules removed, and any new application responsibilities. Include the cost of local adapters when comparing complexity. Exercise one failure and recovery path per consumer. Keep the existing path if the migration adds complexity without a demonstrated correctness, usability, or performance benefit. Use the [small systems](../../../examples/analytical-workflows/README.md) to test standalone use separately from integration.

## Reproducible baseline

Use the [DuckDB fixtures](PRIORITIES-AND-OWNERSHIP.md#priority-1--prove-what-each-view-should-contain) as hand-checked expected values. Compare keys before sampling. Detect duplicate records by comparing sorted arrays with multiplicity. Compare grouped totals separately. A single count cannot distinguish two equally sized selections.

Bind predicted IDs to domain keys before creating new session IDs. Use fixed input order for reproducible sums and specify tolerances for GPU or floating-point outputs.

## Failure cases and release evidence

- Resolve a delayed read after a selection change, workspace switch and disposal. Only the current request can change the screen.
- Inject a failed write before committing and a failed redraw after committing. Verify no partial edit in the first case and a single write plus view retry in the second.
- Reorder, filter and reload a collection. Verify both directions of Map–Plot linking, grouped provenance and stale-pick rejection. Reopen a saved link with fresh session IDs.
- Compare query plans, rows processed, allocations, upload bytes and redraw counts against the old path. Record data size, device, browser, warm-up and repetitions. Keep a full replacement fallback.
- Run targeted unit tests and browser scenarios for changed consumers. Use `make verify` and `make package-validate` for public changes. Run the affected Map and Compute WebGPU fixtures and exercise the [UI gallery](../../../gallery/src/autk-ui) before claiming interaction parity. Include one headless Core plus DB example and one Map plus Plot example without DB.
- Document actual adopter decisions and intentional exceptions in the roadmap. Commit, push and merge each implementation group only under the repository's Git instructions. Publishing remains a separate decision.
