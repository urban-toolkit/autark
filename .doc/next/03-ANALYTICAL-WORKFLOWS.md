# 3. Analytical workflows and module interoperability

[Takeaways](AUTARK-TAKEAWAYS.md) · [Coordination](02-COORDINATION.md) · [Next — plots](04-PLOT-INTERACTIONS.md)

**Groups A–C and the property workflows in D–E implemented.** Core exports `parseFilter` and `evaluateFilter`. DB accepts a parsed filter in `getLayer` and exports `filterSql` for custom queries. The lot explorer uses an application-local selection adapter. Core now applies validated property edits. [Group E](analytical-workflows/GROUP-E-APPLICATION.md) covers persistence and refresh. Group F is complete with existing UI APIs. All five Group G pilots are complete. Geometry and membership edits remain separate follow-ups.

The objective of this cycle is to improve **interoperability between independent Autark modules**, making analytical applications simpler to implement, more consistent, and more robust.

The main architectural decision is that **Autark provides the infrastructure for communication, while applications control synchronization and analytical behavior.**

## Runnable examples

[Try the small systems](../../examples/analytical-workflows/README.md) to compare a brush over sampled and complete data, run the same condition in JS and DuckDB, preview or save an edit, and discard a delayed result. The examples use local prototypes alongside existing package APIs. They include a [comparison of application complexity](../../examples/analytical-workflows/README.md#does-the-proposal-simplify-application-code).

## Review status

| Phase | Status | Deliverable |
| --- | --- | --- |
| 1. Architecture | Complete | [Module boundaries](analytical-workflows/MODULE-INTEROPERABILITY.md), [application data flow](analytical-workflows/DATA-FLOW-AND-SYNCHRONIZATION.md) and [repository conventions](../../AGENTS.md#module-interoperability) |
| 2. Infrastructure audit | Complete | [Five applications](analytical-workflows/ANALYTICAL-INVENTORY.md), [library examples](analytical-workflows/LIBRARY-INVENTORY.md), [predicate semantics](analytical-workflows/PREDICATE-CONTRACT.md) and the seven group proposals below |
| 3. Implementation | Pilots complete | Groups A–C and D–E property workflows implemented. Group F is complete with existing UI APIs. All five Group G pilots are complete. Each group needs a separate review before shipping. |

The audit describes revision `c9663de3`. The [reference fixtures](analytical-workflows/PRIORITIES-AND-OWNERSHIP.md#priority-1--prove-what-each-view-should-contain) define expected results for testing. The runnable lot explorer uses a different synthetic dataset.

## Architectural principles

These principles will guide all implementation groups.

- Every library must remain independently useful.
- Core owns shared data structures, protocols, and general-purpose utilities.
- Each module owns its execution mechanisms.
- UI remains framework-independent and has zero Autark dependencies.
- Applications own data, propagation, synchronization, persistence, and invalidation.
- Preserve existing public names, signatures, and behavior. Reuse existing methods before adding public APIs. See the [API alignment review](09-API-ALIGNMET.md).
- New infrastructure must demonstrate a concrete benefit in real applications.

### Dependency architecture

```text
                      Application
                           │
       ┌─────────┬─────────┼─────────┬─────────┐
       ▼         ▼         ▼         ▼         ▼
    Autk DB   Autk Map  Autk Plot  Compute   Autk UI
       │         │         │         │
       └─────────┴────┬────┴─────────┘
                      │
                      ▼
                  Autk Core
```

## Implementation roadmap

Each group page records the current implementation, missing capability, proposed code and files, compatibility concerns and acceptance tests. All seven groups have been audited.

| Group | Implementing owner | Deliverable | First proof |
| --- | --- | --- | --- |
| [A. Predicates](analytical-workflows/GROUP-A-PREDICATES.md) | Core | Typed expressions, runtime validation and pure JS evaluation | Explicit missing-value semantics on the same six lots |
| [B. SQL compilation](analytical-workflows/GROUP-B-SQL.md) | DB | Bind a Core predicate to trusted columns | DuckDB and JS agree on each row and aggregate |
| [C. Selections](analytical-workflows/GROUP-C-SELECTIONS.md) | Core, Map, Plot | Separate concrete IDs, spatial intent and attribute criteria | Reordered views and empty brushes retain meaning |
| [D. Collection changes](analytical-workflows/GROUP-D-CHANGES.md) | Core | Validated property edits and a change summary, followed by geometry and membership | One score update preserves ID, geometry and unrelated properties |
| [E. Applying changes](analytical-workflows/GROUP-E-APPLICATION.md) | DB, Map, Plot, Compute | Explicit local updates and measured fallbacks | Compare incremental and full refresh, including failed writes |
| [F. Optional helpers](analytical-workflows/GROUP-F-UI.md) | UI | Recipes and justified additions for replay, cancellation and disposal | Late reads cannot overwrite newer state |
| [G. Integration](analytical-workflows/GROUP-G-INTEGRATION.md) | Applications | Baselines, individual migrations and parity checks | Compare sorted keys, measures, context and failure recovery |

The roadmap tracks the first proof for each group. The [implementation order](#implementation-order) lists proposed branches and dependencies. The group pages own the detailed contracts and acceptance tests. API names and signatures remain subject to review.

### Group A — Unified filtering representation

**Verification on `feat/core-filters`.** `make verify` passed with 2,191 tests passing and 3 skipped, including successful workspace type checks and package validation. All 39 Plot filtering browser checks and the lot explorer browser test passed. The headless examples passed with the existing local SQL adapter. Group B subsequently replaced the example compiler with `filterSql`.

[Detailed proposal](analytical-workflows/GROUP-A-PREDICATES.md)

#### Objective

Establish a common representation for filters that can be exchanged between modules and evaluated in JavaScript or compiled into SQL.

#### Supported operations

| Category | Operations |
|---|---|
| Identity | `ids` |
| Equality | `==`, `!=` |
| Comparison | `>`, `>=`, `<`, `<=` |
| Intervals | Open or closed endpoints, with at least one bound |
| Membership | `in`, `not-in` |
| Missing values | `is-null`, `is-not-null` |
| Logical composition | `and`, `or`, `not` |
| Boolean values | True and false comparisons |
| Nested expressions | Arbitrary validated combinations |

#### Example

```typescript
const expression = {
    op: 'and',
    terms: [
        {
            op: 'ids',
            values: selectedIds,
        },
        {
            op: 'range',
            field: 'height',
            min: 30,
            max: 60,
        },
        {
            op: 'in',
            field: 'landuse',
            values: ['commercial', 'residential'],
        },
    ],
} as const;

const fields = { height: 'number', landuse: 'string' } as const;
const filter = parseFilter(expression, fields, { nulls: 'sql' });
```

#### Core API

Use `parseFilter` to validate an expression and `evaluateFilter` to test one record. Evaluate the same validated filter repeatedly. The [lot explorer](../../examples/analytical-workflows/ranges.mjs) uses an application-local adapter. `matchingIds` and `filterCollection` in later sketches are illustrative helpers outside the published API. Preserve the original IDs and input order.

An omitted filter leaves the population unrestricted. An active `ids` leaf with no values matches nothing. Session IDs are meaningful only in the corresponding population. Persist stable keys or attribute conditions for replay. See the [filter contract](analytical-workflows/PREDICATE-CONTRACT.md) for missing values and validation.

#### Additional requirements

- TypeScript type safety.
- Runtime validation.
- Explicit missing-value semantics.
- Serializable attribute expressions.
- Preservation of feature identity.
- Protection against malformed and excessively complex expressions.

#### Expected benefit

A filter can be defined once and interpreted consistently by different modules.

### Group B — Database filtering and SQL compilation

[Implementation and tests](analytical-workflows/GROUP-B-SQL.md) · [Runnable query example](../../examples/analytical-workflows/02-query.mjs)

#### Objective

Allow Autk DB to consume the unified filtering representation directly.

**Verification on `feat/db-filters`.** `make verify` passed with 2,199 tests passing and 3 skipped. Core, `getLayer`, and custom SQL agreed on the lot explorer fixture. The OSM tests covered grouped and element exports for both Overpass and PBF, including fallback after provenance invalidation. Registering this filter on a raster layer raises an error.

#### B1. Filter stored features with `getLayer()`

```typescript
const buildings = await db.getLayer('buildings', {
    filter,
});
```

For an ID-only or attribute-only query, validate the smaller expression in the same way.

```typescript
const bySelection = parseFilter(
    { op: 'ids', values: selectedIds }, {}, { nulls: 'sql' }
);
const byHeight = parseFilter(
    { op: '>', field: 'height', value: 50 }, fields, { nulls: 'sql' }
);
const selected = await db.getLayer('buildings', { filter: bySelection });
const tall = await db.getLayer('buildings', { filter: byHeight });
```

#### B2. Compile custom conditions with `filterSql()`

Allow applications to reuse the same filter in custom analytical queries.

```typescript
// This projection exposes a trusted numeric height column.
const where = filterSql(byHeight, { height: 'height' });

const result = await db.rawQuery({
    query: `
        WITH source AS (
            SELECT CAST(properties->>'height' AS DOUBLE) AS height
            FROM buildings
        )
        SELECT AVG(height)
        FROM source
        WHERE ${where}
    `,
    output: {
        type: 'RETURN_OBJECT',
    },
});
```

#### B3. Preserve the distinction between filtering and exporting

Filtering always happens against the internal database representation.

```text
          Stored features
                 │
                 ▼
            Apply filter
                 │
                 ▼
           Matching rows
                 │
                 ▼
          Export format
           /          \
     Standard       OSM elements
```

```typescript
await db.getLayer('buildings', {
    filter,
    osmElements: true,
});
```

`osmElements` exclusively controls the output representation. A matching parent exports all its elements. An exported element has its own identity. Resolve the parent explicitly before filtering by stored IDs. A fallback to grouped output must retain the filter.

For custom SQL, supply trusted column bindings separately from the filter. Reject an ID leaf without a verified identity binding. Keep existing spatial APIs separate. See [DB execution and export tests](analytical-workflows/GROUP-B-SQL.md#filter-stored-features-before-export).

#### B4. Database execution requirements

- Safe SQL generation.
- Field and identifier validation.
- Efficient filtering of large ID selections.
- Support for nested properties through controlled field bindings.
- Consistency with Core filtering semantics.
- Preservation of existing spatial selection APIs.

#### Expected benefit

Applications can perform database-side filtering and aggregation without manually constructing SQL for common conditions or transferring unnecessary records to JavaScript.

### Group C — Selection protocol consistency

[Implementation and tests](analytical-workflows/GROUP-C-SELECTIONS.md) · [Lot explorer adapter](../../examples/analytical-workflows/selection-intent.mjs)

**Implemented on `feat/selection-protocol`.** The browser and Node examples share an application-local adapter. The public APIs remain unchanged. Map and Plot retain their ID methods, grouped Plot selections retain shares, and spatial requests use `NamedSelection`. A brush with no sample matches can still select a source record.

#### Objective

Standardize how modules express selections and distinguish selected features from the conditions that produced them.

#### C1. Preserve identity-based selection

Continue using the existing `autkId` infrastructure.

```typescript
map.setSelection('buildings', ids);

plot.setSelection(ids);
```

#### C2. Support predicate-based interactions

The lot explorer snapshots the IDs reported by Plot together with a validated filter derived from the brush’s data bounds. The application selects one interpretation per recipient.

```js
const snapshot = brushSnapshot(event)
const marked = filterFor(selectionIntent(snapshot, 'sample'))
const fullSource = filterFor(selectionIntent(snapshot, 'all'))
```

For a brush around unplotted lot F, `marked` is a filter with an empty ID list and `fullSource` matches F. Clearing produces `undefined` in both cases. A cleared restriction allows all eligible rows and clears the highlights.

When Plot displays a sample, use the IDs for highlighting the sample or the condition for querying the full source. Combining both with AND would restrict the result to sampled IDs.

#### C3. Distinguish selection states

| State | Meaning |
|---|---|
| Cleared | No filtering restriction |
| Empty | Active selection with zero matching features |
| Identity | Specific selected features |
| Predicate | Features satisfying a condition |
| Spatial | Features satisfying a spatial selection |

#### C4. Preserve existing spatial selection infrastructure

- `NamedSelection`
- `Place`
- `Flow`
- `Ring`
- `SelectionData`
- `FeatureIndex`

Extend or adapt these structures where necessary.

#### Expected benefit

Applications can intentionally choose whether an interaction should highlight specific features or evaluate an analytical condition against a larger population.

### Group D — Collection modification protocols

[Implementation and measurements](analytical-workflows/GROUP-D-CHANGES.md) · [Runnable preview and save](../../examples/analytical-workflows/03-write.mjs)

#### Objective

Standardize how applications describe changes to collections.

#### Modification roadmap

| Operation | Purpose |
|---|---|
| Set property | Create or modify an attribute |
| Unset property | Remove an attribute |
| Update geometry | Modify a feature's geometry |
| Insert | Add new features |
| Remove | Remove existing features |
| Replace | Supply an entire new collection |

`applyCollectionChanges` supports `set` and `unset` on identified vector features. Geometry, insert, remove, and replace operations are outside the initial property batch. Continue using full snapshots for structural changes.

#### Example

```typescript
import { applyCollectionChanges, type PropertyEdit } from '@urban-toolkit/autk-core';

const changes: PropertyEdit[] = [
    {
        op: 'set',
        id: buildingId,
        path: ['compute', 'skyViewFactor'],
        value: 0.73,
    },
];
```

#### Core API

```typescript
const { collection, summary } =
    applyCollectionChanges(buildings, changes);
```

Where justified, Core could also support comparing specific properties.

```typescript
const changes = diffProperties(
    original,
    computed,
    [['compute', 'skyViewFactor']],
);
```

#### Change summaries

```typescript
{
    affectedIds: [12, 25, 42],
    changedProperties: [
        ['compute', 'skyViewFactor']
    ],
    geometryChanged: false,
    membershipChanged: false,
}
```

#### Requirements

- Preserve feature identities.
- Preserve unrelated properties.
- Support nested properties.
- Validate changes before application.
- Avoid partial modifications on failure.
- Avoid unnecessary copying.
- Preserve the original collection when creating a modified snapshot.

#### Expected benefit

Applications can communicate modifications explicitly and determine which subsequent operations are necessary.

### Group E — Efficient application of modifications

[Implementation and measurements](analytical-workflows/GROUP-E-APPLICATION.md)

**Implemented on `feat/incremental-updates` for property edits.** The application owns dependency tracking, write ordering, and refresh decisions.

| Module | Update path |
|---|---|
| DB | `patchProperties` applies Core edits to current vector properties by stored session ID. `updateTable` still supports complete features. |
| Map | `updateThematic` realigns values, recomputes the domain and uploads visible thematic state without replacing unchanged geometry. |
| Plot | `updateCollection` refreshes dependent charts. Skip replacement when all chart inputs are unchanged. |
| Compute | The lot example dispatches independent rows and merges results by ID. Rerun scene-dependent work on the complete scene. |

#### Optimization opportunities

| Modification | Potential execution |
|---|---|
| Color change | Update visual state |
| Attribute change | Update relevant values and buffers |
| Selection change | Update selection masks |
| Geometry change | Rebuild affected geometry |
| Feature insertion | Update collection and indexes |
| Feature removal | Update membership and indexes |
| Raster values | Update raster resources |

A property modification can also affect geometry or global statistics. For example, modifying building height may require rebuilding the mesh.

The application remains responsible for deciding which analytical results need recomputation.

#### Expected benefit

Reduce unnecessary collection transfers, memory allocations, geometry reconstruction, and GPU uploads.

Performance improvements must be demonstrated through benchmarks.

### Group F — Optional coordination helpers

[Implementation and tests](analytical-workflows/GROUP-F-UI.md)

**Completed on `feat/ui-coordination`.** The [standalone search panel](../../examples/analytical-workflows/search-panel.mjs) combines `Latest` and `linked`. Application code owns refresh, cancellation, busy state and disposal. No public API changes or new dependencies were needed.

#### Objective

Make Autk UI useful for coordinating independent components, including applications completely outside the Autark ecosystem.

#### Existing infrastructure to preserve

| Helper | Responsibility |
|---|---|
| `linked()` | Communication between components |
| `choices()` | Reactive application state |
| `bindUrl()` | URL synchronization |
| `Latest` | Stale-result protection |
| `Opening` | Asynchronous resource lifecycle |
| Codecs | Serialization and validation |

#### Decision

Keep scheduling local. Pulse coalesces pending bins, TaxiVis coordinates startup, and Chronicles guards multiple reads per refresh. Revisit a shared helper if two applications converge on the same lifecycle. Package validation checks that UI stays independent of Core and the other modules.

#### Example

```typescript
const filters = linked<ReturnType<typeof parseFilter> | null>({ initial: null });
const reads = new Latest();

const disconnectMap = filters.connect('map', filter => {
    const ids = filter === null ? [] : matchingIds(buildings, filter);
    map.setSelection('buildings', ids);
});

const disconnectDB = filters.connect('database', filter => {
    const current = reads.start();
    void refresh();

    async function refresh() {
        try {
            const result = await db.getLayer('buildings', {
                filter: filter ?? undefined,
            });
            if (current()) updateStatistics(result);
        } catch (error) {
            if (current()) showError(error);
        }
    }
});

function dispose() {
    disconnectMap();
    disconnectDB();
    reads.cancel();
}
```

The application defines these connections and publishes validated filters. Clearing removes highlights and reloads unrestricted statistics. An active empty selection keeps statistics empty. `linked` delivers synchronously, so the application guards delayed reads. Accepted writes need separate ordering.

Autk UI has no dependency on Core or any other Autark package. Applications can use the same helpers for plain JavaScript values and callbacks.

#### Expected benefit

Reduce coordination boilerplate and improve application robustness while preserving complete UI independence.

### Group G — Application integration and validation

[Pilot results and remaining work](analytical-workflows/GROUP-G-INTEGRATION.md)

**Five pilots complete on `feat/analytical-integration`.** Urban Chronicles and TaxiVis now use Core predicates and DB SQL compilation. Both retained row membership on the tested datasets. Typed conditions added query cost in both pilots. See the [Chronicles measurements](analytical-workflows/GROUP-G-INTEGRATION.md#local-query-measurements) and [TaxiVis measurements](analytical-workflows/GROUP-G-INTEGRATION.md#taxivis-query-measurements). [Urbane](analytical-workflows/GROUP-G-INTEGRATION.md#urbane-results) isolates score calculations and keeps interactive changes in memory. [Urban Pulse](analytical-workflows/GROUP-G-INTEGRATION.md#urban-pulse-results) restores saved brushes by domain key and isolates heatmap reads by city. [Shadows](analytical-workflows/GROUP-G-INTEGRATION.md#shadows-results) keeps geometry proposals local, invalidates outdated results and compares only cells measured in both scenes.

#### Objective

Demonstrate that the new infrastructure provides real benefits in existing applications.

| Application | Main improvements |
|---|---|
| **Urban Chronicles** | Predicate compilation, Boolean filtering, reduced SQL duplication |
| **TaxiVis** | Attribute ranges, linked analytical filters, consistent query semantics |
| **Urbane** | Computed attribute propagation, database updates, collection synchronization |
| **Urban Pulse** | Selection representation, asynchronous coordination, and temporal filtering |
| **Shadows** | Scenario isolation, collection modifications, and result invalidation |

We will preserve specialized analytical functionality in each application.

#### Validation criteria

| Criterion | What we will measure |
|---|---|
| Simplicity | Application code and duplicated logic removed |
| Structure | Separation of analytical and infrastructure responsibilities |
| Robustness | Invalid inputs, stale requests, and failed updates |
| Correctness | Identical feature membership and analytical results |
| Performance | Execution time, memory, and GPU transfers |
| Independence | Standalone use of every module |
| Compatibility | Existing applications and gallery examples |

## Example application workflow

This sketch assumes a complete building layer with stable keys, one writer, and an existing map and plot. The computed score belongs to the same identified features and affects only thematic values. The application supplies the compute configuration, verification, and field bindings.

```typescript
const buildings = await loadVectorBuildings(db);
const computed = await computeScores(buildings);
const changes = diffProperties(buildings, computed, [['compute', 'skyViewFactor']]);
const { collection: preview, summary } = applyCollectionChanges(buildings, changes);

// This application saves nonempty batches against the same DB session.
if (summary.affectedIds.length) {
    await db.patchProperties({ tableName: 'buildings', changes });
}

const saved = await reloadAndVerify(db, preview);
map.updateThematic('buildings', {
    collection: saved, property: 'properties.compute.skyViewFactor',
});
plot.updateCollection(saved);

// Both readers bind the logical field to the same nested numeric property.
const filter = parseFilter(
    { op: '>', field: 'compute.skyViewFactor', value: 0.7 },
    { 'compute.skyViewFactor': 'number' },
    { nulls: 'sql' },
);
const ids = matchingIds(saved, filter);
map.setSelection('buildings', ids);
plot.setSelection(ids);
const filtered = await db.getLayer('buildings', { filter });
```

For a preview, stop before persistence and render the draft separately. If a redraw fails after commit, retry the view from saved data. See [failure and recovery scenarios](analytical-workflows/DATA-FLOW-AND-SYNCHRONIZATION.md#failure-and-recovery-scenarios) and the [runnable write example](../../examples/analytical-workflows/03-write.mjs).

## Keep view scope separate from predicate semantics

The [TaxiVis request snapshot](../../usecases/src/taxivis/engine.ts#L77) gives a useful test oracle. Let S include the spatial query and its attribute constraints, T the temporal filter, H the histogram brush and X the scatter brush.

| Consumer | Predicates | Reason |
| --- | --- | --- |
| Hourly series | S, H, X | Preserve context outside the time window. |
| Histogram | S, T, X | Keep alternative bins visible. |
| Scatter | S, T, H | Keep other points available for brushing. |
| Focused output | S, T, H, X | Apply the complete question. |

For TaxiVis' final fare bin, clipping the upper predicate to the chart maximum would lose overflow fares. Compile against the same clamped bin expression used to aggregate the chart. Preserve the half-open wall-clock time window separately.

For PLUTO, a location with lots of 2,500 and 8,000 square feet passes a 2,000–5,000 filter through the first lot. If its displayed measure is total lot area, the retained location still shows 10,500. An aggregate over matching lots would show 2,500. Both are valid analytical operations. Make the choice explicit at the query layer.

## What we will leave for future cycles

- General-purpose GPU predicate compilation.
- Automatic dependency tracking.
- Advanced temporal expression languages.
- Arbitrary mathematical expressions.
- Generic visual query builders.
- Automatic analytical lineage inference.
- Unified spatial and attribute expression trees beyond the initial supported scope.
- Specialized incremental optimizations without demonstrated performance benefits.

We will also avoid introducing a mandatory global state manager, centralized dataset registry, automatic database synchronization, or cross-module dependencies.

## Implementation order

| Order | Group | Proposed branch |
|---|---|---|
| 1 | A — Unified filtering | `feat/core-filters` |
| 2 | B — Database filtering | `feat/db-filters` |
| 3 | C — Selection consistency | `feat/selection-protocol` |
| 4 | D — Collection modifications | `feat/collection-changes` |
| 5 | E — Efficient updates | `feat/incremental-updates` |
| 6 | F — UI helpers | `feat/ui-coordination` |
| 7 | G — Application integration | `feat/analytical-integration` |

1. Capture [the reference results](analytical-workflows/PRIORITIES-AND-OWNERSHIP.md) before changing either executor. Start A with session IDs, typed scalar fields, validation and a standalone JS test. Keep current Plot semantics available.
2. Implement B against A. Verify SQL parity before migrating Chronicles and then TaxiVis. C can reuse A for criteria and existing Core selections for identity and geography.
3. Begin D with property edits. Use E to test explicit application of those edits, with existing full-snapshot operations as controls. Keep geometry changes and inserts separate from the first experiment.
4. Use F recipes throughout. Promote an additional UI primitive only after confirming repeated needs. G starts with baselines and closes with integration evidence across all five apps.

Use a dedicated branch for each implementation group. Record actual tests, compatible migrations, remaining exceptions and performance evidence. Verify public exports and packed consumers. Follow [repository Git rules](../../AGENTS.md#git) for commits, pushes and merges. Publication is separate.

Each group includes regression tests, applicable gallery validation, documentation, and review. Track adoption, exceptions, and measurements here as work lands.

## The most important success criterion

At the end of this cycle, we should be able to demonstrate the following.

> A developer can build an analytical application using any combination of Autark modules, exchange data, selections, filters, and modifications through standardized protocols, and retain complete control over the application's behavior.

**The libraries should make applications simpler, better structured, and more robust, while preserving their independence.**

This will be the guiding principle for all seven implementation groups.
