# 3. Carrying an analytical question across modules

Urban Chronicles can show a sample of 4,000 lots in a scatterplot. In one [regression test](../../usecases/test/urban-chronicles-query.test.ts), the lot that qualifies a block for inclusion is the 4,001st lot. A query built from the IDs of visible marks would miss that block entirely.

That example explains why [feature identity](02-COORDINATION.md) solved only part of the coordination problem. When someone brushes a range of lot areas, they might want to highlight the visible points, find every matching lot in the database, or show blocks containing at least one match. The bounds are identical. The population and the unit of the answer change.

## One filter can now run in JavaScript and DuckDB

Previously, applications such as Chronicles translated each operator into SQL and handled quoting and missing values themselves. It was easy for a local preview and a database result to disagree at a boundary.

Core now validates one filter with `parseFilter()` and evaluates it locally with `evaluateFilter()`. DB accepts that filter in `getLayer()` and applies it before exporting features. For custom queries, [Chronicles](../../usecases/src/chronicles/data.ts) uses `filterSql()` to bind the same logical fields to trusted SQL columns.

Suppose the `lots` layer records area in square feet. The chart needs to highlight matches in a sample while a report needs every qualifying lot.

```ts
import { evaluateFilter, parseFilter } from '@urban-toolkit/autk-core'
import type { AutkDb } from '@urban-toolkit/autk-db'
import type { FeatureCollection, Geometry } from 'geojson'

export async function selectLots(db: AutkDb, sample: FeatureCollection<Geometry | null>) {
  const filter = parseFilter(
    { op: 'range', field: 'area', min: 2000, max: 5000 },
    { area: 'number' },
    { nulls: 'sql' },
  )
  const visible = sample.features.filter(f =>
    evaluateFilter(filter, { read: key => f.properties?.[key] }) === true
  )
  const all = await db.getLayer('lots', { filter })
  return { visible, all }
}
```

Both ends of the interval count. With the SQL missing-value policy, a missing area yields an unknown result, so only explicit matches pass. A sample containing one qualifying lot can return `visible.length === 1` while the full query returns two lots. Clearing the filter removes the restriction. An active filter with no matches should still return zero rows.

## A property edit can now be previewed before it is saved

The return trip raised a different problem. After Compute produces a score, an app may need a temporary scenario, a permanent database change, or both. Rebuilding the layer for one score obscures which feature changed. Updating a whole stored record also risks replacing unrelated properties or geometry.

Core now accepts an explicit batch of property edits and returns a new collection with a change summary. In the same file, use the identified lots from the full query to preview a score on the first match.

```ts
import { applyCollectionChanges, FeatureIndex, type PropertyEdit } from '@urban-toolkit/autk-core'

export function previewScore(lots: FeatureCollection<Geometry | null>) {
  const id = new FeatureIndex(lots).idAt(0)
  if (id === undefined) return
  const changes: PropertyEdit[] = [
    { op: 'set', id, path: ['compute', 'score'], value: 0.8 },
  ]
  return { changes, ...applyCollectionChanges(lots, changes) }
}
```

Call `const preview = previewScore(all)`. If a lot matched, the app can display `preview.collection` and highlight `preview.summary.affectedIds`. The original collection remains available for cancellation. To commit, call `await db.patchProperties({ tableName: 'lots', changes: preview.changes })` in the same DB session. The path starts inside `feature.properties`.

## Module boundaries

[Core](../../autk-core/src/collection-changes.ts) describes a change, [DB](../../autk-db/src/db.ts) persists it on request, and each view updates when the application supplies new data. The application still decides which results need refreshing and what they mean.

For example, a block with lots of 2,500 and 8,000 square feet qualifies through the smaller lot. Its **total area** is 10,500 square feet. Its **matching area** is 2,500. Keeping that choice in the application lets two views use the same filter and report different, valid measures.

[Next — Restoring the question behind a brush](04-PLOT-INTERACTIONS.md)
