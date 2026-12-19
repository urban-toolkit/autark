# What each Autark library does with a filter

[Application inventory](ANALYTICAL-INVENTORY.md) · [Proposed implementation](PRIORITIES-AND-OWNERSHIP.md) · [Comparison rules](PREDICATE-CONTRACT.md)

This guide follows one question through the current libraries. **Which lots have 2,000–5,000 square feet and a land use outside category 09?** The answer depends on how the application treats an unknown land use. The examples use the current APIs at `c9663de3`. The SQL runs independently in DuckDB. The SQL examples use illustrative data. TypeScript excerpts assume the surrounding application supplies the data and initialized objects.

## A reproducible example

Run this query to see the difference between Chronicles and ordinary SQL negation. The IDs are fixture labels. Here `landuse` is text, so `'09'` keeps its leading zero.

```sql
WITH lots(id, block, lotarea, landuse) AS (
  VALUES ('A', 7, 2500, '01'),
         ('B', 7, 8000, '01'),
         ('C', 8, 3000, NULL),
         ('D', 9, 5000, '09'),
         ('E', 9, NULL, '01'),
         ('F', 10, 2000, '02')
)
SELECT id,
       coalesce(lotarea BETWEEN 2000 AND 5000, false)
         AND NOT coalesce(landuse IN ('09'), false) AS chronicles,
       lotarea BETWEEN 2000 AND 5000
         AND NOT (landuse IN ('09')) AS sql_logic
FROM lots ORDER BY id
```

| Lot | Chronicles | SQL logic | Why |
| --- | --- | --- | --- |
| A | true | true | Within range and outside category 09 |
| B | false | false | Above the upper bound |
| C | true | unknown | Chronicles converts missing membership to false before NOT |
| D | false | false | At the inclusive upper bound but excluded by category |
| E | false | unknown | Missing area |
| F | true | true | At the inclusive lower bound |

A WHERE clause retains only true rows. Chronicles keeps **A, C, F**. SQL keeps **A, F**. Applying `coalesce` to the entire expression would still lose C.

There is a second decision. A qualifies block 7. If the chart shows the full area of retained blocks, it displays **10,500** for block 7. Summing only the qualifying lots gives **2,500**. The [location query](../../../usecases/src/urban-chronicles/data.ts) selects distinct parent keys. The [application](../../../usecases/src/urban-chronicles/main.ts) uses them to select histories. A predicate alone cannot choose the measure.

## Core — resolve fields and identities

[Property access](../../../autk-core/src/utils-data.ts) resolves nested paths and can fall back to a literal dotted key. [FeatureIndex](../../../autk-core/src/feature-identity.ts) assigns missing session IDs and maps positions to IDs. These solve separate problems.

```ts
import { FeatureIndex, valueAtPath } from '@urban-toolkit/autk-core'
import type { FeatureCollection } from 'geojson'

function matchingIds(lots: FeatureCollection, keys: ReadonlySet<string>) {
  const index = new FeatureIndex(lots)
  const positions = lots.features.flatMap((feature, i) => {
    const key = valueAtPath(feature.properties, 'lotKey')
    return typeof key === 'string' && keys.has(key) ? [i] : []
  })
  return index.idsAt(positions)
}
```

Given keys A, C, F and a collection ordered F, B, A, the positions are 0 and 2. C has no local feature. The function returns the session IDs of F and A. Store domain keys in a shared link and resolve them again after loading. The fixture uses `lotKey`. Chronicles uses `bbl` for lot identity and separate geometry IDs for shapes.

A field such as `sjoin.avg.skyExposure` can be a nested JS path. Quoting that entire string as one SQL identifier targets a column literally named `sjoin.avg.skyExposure`. A schema must tell each executor where to read the same logical field.

Core also supplies [NamedSelection, pointInRing and pointInGeometry](../../../autk-core/src/selection.ts). Pulse tests pulse coordinates against regions. Shadows tests receiver cells against an ROI. Those geometric tests say nothing about category 09.

**Since the audit.** [Group A](GROUP-A-PREDICATES.md) added `parseFilter` and `evaluateFilter` for typed attributes and session IDs. The examples above describe the original baseline.

## DB — select a population and calculate measures

### Spatial selection already has a compiler

This example uses the current [selectionSql](../../../autk-db/src/selection-sql.ts). The number 7 is a neighborhood key in the trip table.

```ts
import { NamedSelection } from '@urban-toolkit/autk-core'
import { selectionSql } from '@urban-toolkit/autk-db'

const area = new NamedSelection('Pickup area', '#2468ab')
area.addPlace({ kind: 'feature', layer: 'neighborhoods', id: 7 })
const pickup = selectionSql(area, {
  pickup: { location: ['px', 'py'], links: { neighborhoods: 'pu_nbhd' } }
}, { at: ['pickup'] })
```

The resulting condition tests `"pu_nbhd" IN (7)`. [TaxiVis](../../../usecases/src/taxivis/sql.ts) also provides a directed pickup-to-dropoff pair and a callback for cached region tables. An empty spatial selection with no compiled terms yields SQL false. The caller decides when to omit that clause for an unrestricted view.

### Attribute filters currently come from the app

The [Chronicles editor](../../../usecases/src/urban-chronicles/lot-filter-model.ts) can express the opening example today. This snippet runs from the repository root with TypeScript support.

```ts
import { plotFilterPredicate } from './usecases/src/urban-chronicles/lot-filter-model.ts'

const where = plotFilterPredicate({
  expression: 'F1 AND NOT F2',
  conditions: [
    { id: 'F1', attribute: 'lotarea', range: [2000, 5000] },
    { id: 'F2', attribute: 'landuse', range: ['09'] }
  ]
})
```

The application parses condition IDs and parentheses, validates numeric attributes and quotes category values. DB executes the resulting query through `rawQuery`. An empty condition list returns JS `null`, so the caller omits the clause. The [proposed compiler](PRIORITIES-AND-OWNERSHIP.md#how-the-compiler-would-work) would take over SQL construction after the editor resolves the condition IDs.

### A spatial join can change the meaning of a filter

[Urbane](../../../usecases/src/urbane/src/db.ts) first joins buildings to neighborhoods. Its SQL then examines the list of matches. This reduced query demonstrates why an ordinary join can inflate totals.

```sql
WITH buildings(id, matches) AS (
  VALUES ('B1', '[{"name":"Chelsea"},{"name":"Midtown"}]'),
         ('B2', '[]'),
         ('B3', '[{"name":"SoHo"}]')
)
SELECT id FROM buildings
WHERE EXISTS (
  SELECT 1 FROM json_each(matches) AS m
  WHERE m.value->>'name' IN ('Chelsea', 'Midtown')
)
ORDER BY id
```

Expected result is **B1 once**. A flattened join would yield two matching rows for B1. In production the list is under `properties.sjoin.matches` and the name is `properties.ntaname` on each match. A scalar membership test can cover the inner comparison only.

Urbane then requests grouped nearby measurements through [spatialQuery](../../../autk-db/src/use-cases/spatial-join/interfaces.ts). For example, the following call assumes an initialized database and loaded tables.

```ts
await db.spatialQuery({
  tableRootName: 'active_buildings',
  tableJoinName: 'table_osm_roads',
  near: { distance: 300, useCentroid: true },
  groupBy: [{ column: 'compute.skyViewFactor', aggregateFn: 'avg', normalize: true }]
})
```

This modifies the root table. Omitting `near` requests an intersection join. Omitting `groupBy` retains matches. Supported aggregates include count, sum, average, min, max, weighted and collect. [Heatmaps](../../../autk-db/src/use-cases/build-heatmap/interfaces.ts) omit collect and add grid size and Gaussian smoothing.

**Potential addition.** Compile validated scalar fields to a WHERE fragment using [DB quoting helpers](../../../autk-db/src/utils.ts). Keep spatial joins, collection traversal, grouping and sampling under explicit query control.

## Plot — filter the records supplied to the chart

The following is a current [PlotConfig filter](../../../autk-plot/src/api.ts) fragment for the opening example.

```ts
import type { FilterCondition } from '@urban-toolkit/autk-plot'

const filter: FilterCondition[] = [
  { attribute: 'lotarea', op: '>=', value: 2000 },
  { attribute: 'lotarea', op: '<=', value: 5000 },
  { attribute: 'landuse', op: 'not-in', value: ['09'] }
]
```

[Plot's matcher](../../../autk-plot/src/transforms/filter.ts) requires every condition to pass. With the six source rows above it keeps A, C, F. That agreement with Chronicles is specific to this input.

| Value reaching the matcher | Test | Plot | DuckDB comparison |
| --- | --- | --- | --- |
| Explicit null | `x <= 0` | true because `Number(null)` is 0 | unknown |
| Missing JS property | `x <= 0` | false because `Number(undefined)` is NaN | An unknown column must be rejected before execution |
| Number 1 | equals text `"01"` | false after string conversion | A typed model should reject a mismatched literal |
| Explicit null | outside `["09"]` | true | unknown under SQL NOT IN |

[Plot's data pipeline](../../../autk-plot/src/plot-base-data.ts) filters source rows before the configured transform. [Presets](../../../autk-plot/src/transforms/presets) handle bins, density, grouping, statistics and sorting. [Top-k](../../../autk-plot/src/transforms/top-k.ts) can combine remaining values into an Others row. [Provenance](../../../autk-plot/src/transforms/provenance.ts) records the relationships between source features and marks.

Chronicles displays up to 4,000 scatter points. A qualifying lot outside that sample has no mark to test. Send brush bounds to the full relation when the question concerns all lots. Use Plot filtering when the supplied records are the intended population.

**Group A.** Compare the [typed JS evaluator](GROUP-A-PREDICATES.md) with the existing matcher. Keep legacy `filter` behavior, transform order, excluded-row provenance and unknown-field errors intact.

## Map — show the result and capture the next question

[Map's selection methods](../../../autk-map/src/map.ts) accept session IDs. Suppose `lots` is the same collection loaded into the map and `matchingIds` is the Core example above.

```ts
const selected = matchingIds(lots, new Set(['A', 'C', 'F']))
map.setSelection('lots', selected)
map.setSkipped('lots', []) // Show all features while highlighting matches.
```

To show only matches, pass the complement to `setSkipped`. Passing the matching IDs would hide the desired lots. [Picking](../../../autk-map/src/map-picking.ts) rejects stale reads after layer replacement. Neither call changes a DuckDB table or recomputes totals.

**Proposed scope.** Keep the current Map API. Let the app decide whether a brush highlights, hides or requests a new query. Test a reordered collection and a missing feature before adding a Map predicate API.

## Compute — measure a scene or derive a score

[ComputeRender](../../../autk-compute/src/api.ts) offers two reductions. These fragments correspond to [road sky exposure](../../../usecases/src/urbane/src/compute-sky.ts) and [building visibility](../../../usecases/src/urbane/src/compute-impact.ts).

```ts
const sky = { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' } as const
const visibility = { type: 'objects' } as const
```

Use either value as the `aggregation` argument to `ComputeRender.run`. Class aggregation can count sky pixels. Object aggregation measures individual objects from viewpoints. [ComputeGpgpu](../../../autk-compute/src/compute-gpgpu.ts) instead runs a supplied shader, for example Urbane's weighted indicator calculation.

Filtering the output to buildings with low visibility preserves all occluders. Removing those buildings before rendering changes what the remaining buildings can see. Shadows has the same distinction between [editing a scene](../../../usecases/src/shadows/engine/scenarios.ts) and [thresholding a display band](../../../usecases/src/shadows/engine/metrics.ts).

**Proposed scope.** Keep scene construction and physical calculations explicit. Compare scalar results after readback if needed. A GPU predicate backend would require separate evidence about data transfer, precision and missing values.
