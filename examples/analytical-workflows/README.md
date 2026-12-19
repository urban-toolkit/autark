# Small systems for reviewing Autark interoperability

The lot explorer and Node examples use Core’s `parseFilter` and `evaluateFilter`. The query example uses DB’s `filterSql` and `getLayer`. The score preview uses Core’s `applyCollectionChanges`. Run commands from the repository root after the normal install and `make build`.

## Try the browser example

```sh
node_modules/.bin/vite examples/analytical-workflows --host 127.0.0.1 --port 5197
```

Open [the lot explorer](http://127.0.0.1:5197/). The six lots are synthetic. They differ from the SQL fixtures in the planning documents.

1. The preset selects area 2,000–5,000 m² and height 30–60 m. The full collection matches **A, C, F**. The plot contains only five features in reverse order. F has no mark.
2. Switch the population to the five plotted lots. The same condition now matches **A, C**. Clear the selection, then draw a new rectangle. An empty rectangle can have zero matches. Clearing removes it entirely.
3. Choose **Compute volumes**. The app requests a full-lot prism calculation for all six records. A yields 2,500 × 35 = 87,500 m³. Changing the brush leaves those measurements intact. This is a synthetic example of scope, not a GPU speed claim.

[The application](selection.mjs) decides which features qualify, then sends session IDs to Map and Plot. It filters the selection to IDs represented in the chart. [The calculation](volume.mjs) uses Compute and Core. The map colors the lots by volume while the plot keeps its brush. Map and Compute need WebGPU. The plot and table remain interactive if Map cannot start. The browser app uses neither DB nor UI.

### Compare a selection with a filter

The [selection adapter](selection-intent.mjs) keeps both the plotted IDs and the rectangle. Draw a small rectangle around area 4,200 and height 44. Only lot F is inside. **Five plotted lots** shows zero matches. **All six lots** shows F. The rectangle stays in place as you switch. Clearing removes the restriction entirely.

A preset computes its sample IDs once. A pointer brush uses the IDs reported by Plot. Only preset and clear actions send selections back to Plot, because an external selection replaces the active brush.

## Headless examples

Each command includes assertions and can run independently. DB examples create a disposable in-memory database. No credentials, remote data or writes to a user's database are involved.

| Command | Direct Autark dependencies including local helpers | Expected observation |
| --- | --- | --- |
| `node examples/analytical-workflows/01-local.mjs` | Core | A and C in the sample, A, C and F in the full collection. Session IDs resolve to the correct reordered positions. |
| `node examples/analytical-workflows/02-query.mjs` | DB and Core | Core, `getLayer`, and custom SQL return A, C, F. Sample IDs select A and C. An empty sample can match F in the full source. Clear returns all six. |
| `node examples/analytical-workflows/03-write.mjs` | DB and Core | C has a preview score of 0.8. The stored value stays 0.4. |
| `node examples/analytical-workflows/03-write.mjs --save` | DB and Core | The application patches C by session ID. Stored score becomes 0.8. The original geometry, neighboring rows, IDs and other fields survive. |
| `node examples/analytical-workflows/03-write.mjs --save --full` | DB and Core | Compare a complete keyed row update against the same expected snapshot. |
| `node examples/analytical-workflows/04-late-read.mjs` | UI alone | Search A, B, A. Only the last request publishes C. A late subscriber sees C even after the first A returns. |

## Does the proposal simplify application code?

### A range in one view

For a single numeric field in a known dataset this is enough:

```js
const tall = lots.features.filter(f => f.properties.height >= 30)
```

Keep that code when no other consumer needs the condition. Parsing a tree and creating a channel would add work to this example.

### The same range in two execution environments

An app maintaining both comparisons manually has to keep field names, boundaries and missing-value behavior aligned. For example, `height <= 60` in JS includes null by coercion. A SQL WHERE comparison excludes NULL. A duplicated upper bound can also drift from inclusive to exclusive.

The [range model](ranges.mjs) and [custom projection](range-sql.mjs) share the same filter.

```js
const filter = rectangle(preset)
const visibleMatches = matching(sample, filter)
const fullMatches = await db.getLayer('lots', { filter })
const query = lotQuery(filter)
```

The application chooses the population and the chart’s rectangle format. DB compiles the filter for a custom projection or resolves properties directly for `getLayer`. The [executable example](02-query.mjs) checks that both DB paths match Core on the same full collection.

### A single edit across copies

[The edit helper](score-edit.mjs) validates the score and previews it with Core. `--save` sends only the edits to `db.patchProperties`. The `--full` comparison checks unique keys and uses `updateTable` with current complete rows in a single-writer fixture. Both verify the stored result, allowing a closed polygon to rotate its starting vertex.

Run `node --expose-gc examples/analytical-workflows/benchmark-updates.mjs` to compare DB costs. The [browser test](volume.browser.ts) compares a full volume calculation with dispatching just the lots whose heights changed. It checks every output after reordering. See [measurements and limitations](../../.doc/next/analytical-workflows/GROUP-E-APPLICATION.md#measurements).

### Measuring property edits

Run `node --expose-gc examples/analytical-workflows/benchmark-changes.mjs` to compare validated edits with a direct rebuild over 20,000 synthetic points. The [benchmark](benchmark-changes.mjs) verifies equal results before timing each path. It reports median elapsed time, approximate retained heap after garbage collection, and copied features. Temporary allocations are excluded from retained heap. The direct rebuild assumes known inputs and skips validation.

### Asynchronous results

[The UI example](04-late-read.mjs) drives a [standalone search panel](search-panel.mjs) with deferred promises. It checks delayed success and failure, cancellation, disposal and busy state during a follow-up read. UI already provides replay and invalidation. No new coordinator is needed here. Use separate guards for unrelated reads and serialize accepted writes explicitly.

## Which changes are worth pursuing?

| Consumer | Keep in the app | Candidate simplification |
| --- | --- | --- |
| [Chronicles](../../usecases/src/urban-chronicles/lot-filter-model.ts) | Editor grammar, sampling and parent scope | Build conditions once and delegate quoting and null semantics to A/B. |
| [TaxiVis](../../usecases/src/taxivis/engine.ts) | Four distinct view populations, recurrence, overflow bins | Share ordinary ranges where they recur. Keep domain-specific calculations explicit. |
| [Urbane](../../usecases/src/urbane/data.ts) | Preview, persistence and join cardinality | Apply D/E to property-only edits. Preserve full replacement after segmenting roads. |
| [Pulse](../../usecases/src/urban-pulse/heatmap.ts) | One validated bin equality and city-specific scheduling | Reuse UI guards where appropriate. A compiler has little payoff for one equality. |
| [Shadows](../../usecases/src/shadows/engine/scenarios.ts) | Scene edits, physical simulation and masks | Preserve draft isolation and explicit commit decisions. Scalar SQL is unnecessary here. |

The independence rule applies to the libraries. An application can combine many modules. A reusable helper should accept values or explicit callbacks without importing a sibling module. Test that the application becomes easier to change by adding a second consumer, checking failure behavior and counting duplicated rules removed. Measure runtime and allocations separately before adopting an optimization.

## Verify

Run the four Node examples above including both write modes. Then run:

```sh
node examples/analytical-workflows/checks.mjs
node autk-plot/test/run-browser.mjs --directory examples/analytical-workflows
```

The browser test requires WebGPU-enabled Chrome. It exercises the real plot, map and Compute APIs. See the [A–G roadmap](../../.doc/next/03-ANALYTICAL-WORKFLOWS.md) for implementation status.
