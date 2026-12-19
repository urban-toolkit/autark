# B. Compile predicates in DB

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Core model](GROUP-A-PREDICATES.md) · [View fixtures](PRIORITIES-AND-OWNERSHIP.md)

**Implemented on `feat/db-filters`.** The SQL compiler sits alongside [selectionSql](../../../autk-db/src/selection-sql.ts). The compiler receives a Core predicate and a trusted mapping to columns. The application controls FROM, joins, sampling, measure and view scope.

## Audit and compatibility

DB already compiles places, closed regions and flows. It has [safe scalar and identifier helpers](../../../autk-db/src/utils.ts) and [raw queries](../../../autk-db/src/use-cases/raw-query/interfaces.ts). Typed attribute filters use a separate optional argument in the layer options. Preserve the semantics of empty spatial selections. A cleared attribute filter is omitted by its caller. An active empty result must stay empty. Invalid input must never become an unrestricted query.

## API and implementation

The [compiler](../../../autk-db/src/predicate-sql.ts) is exported through [DB’s entry](../../../autk-db/src/index.ts). Use the validated `filter` from [Group A](GROUP-A-PREDICATES.md#core-api-and-implementation).

```ts
const where = filterSql(filter, { area: 'lotarea', use: 'landuse' })
const query = 'SELECT bbl FROM lots WHERE ' + where + ' ORDER BY bbl'
```

The false-at-leaf condition has this form, omitting the generated type checks.

```text
(coalesce("lotarea" BETWEEN 2000 AND 5000, false)
 AND (NOT coalesce("landuse" IN ('09'), false)))
```

- Bind every logical field to an own entry. Quote each column as one identifier. Reject missing mappings. A dotted alias is a literal name. Use explicit app-owned projections for derived values or JSON extraction.
- Walk the validated tree exhaustively. Use `quoteSqlLiteral` for text, `sqlNumber` for finite numbers and fixed SQL tokens for operators. Parenthesize groups. Apply coalescing to ordinary comparisons only when requested. Reject unsupported nodes before running a query.
- Preserve [Chronicles' parser](../../../usecases/src/urban-chronicles/lot-filter-model.ts) and migrate its output first. Begin TaxiVis with regular numeric ranges. Keep [time and bin logic](../../../usecases/src/taxivis/sql.ts) local. A last-bin selection must retain a fare of 99.
- Combine application-generated fragments with parentheses. Changing a WHERE condition must not change a join type or move a filter after LIMIT. Keep Urbane's EXISTS around nested matches.

### Identity and null handling

Follow the [shared truth rules](PREDICATE-CONTRACT.md#missing-values-and-negation). In false-at-leaf mode, compile negative membership as `coalesce(column NOT IN (...), false)`. Explicit negation instead produces `NOT coalesce(column IN (...), false)`. Test both with missing data.

Compile empty IDs as `FALSE` at the leaf. Never short-circuit the whole query merely because one branch is empty. Validate the identity binding before generating SQL. For a custom projection require a trusted session-ID column from the same population. Reject an incompatible projection. For custom SQL, supply `filterSql(filter, columns, { idColumn: 'session_id' })`. The projected column must contain valid integer session IDs. DB resolves the private column for `getLayer`.

### Large selections

Below 512 IDs the compiler emits individual integer literals. At 512 or more it uses a single string cast to `BIGINT[]` and an `unnest` subquery. Both paths are side-effect free. A local DuckDB-Wasm check counted matching rows from `range(150000)` using even IDs. After one warm-up, three queries at 65,536 IDs took about 102–105 ms with separate literals and 17–18 ms with a list. Query text sizes were 403,263 and 403,292 characters. At 64 IDs times overlapped. At 512 IDs the list took 1.2–1.4 ms versus 2.5–3.2 ms. These observations include parsing and execution on one machine. Recheck the threshold for other workloads.

## Unified filtering in getLayer

The [options object](../../../autk-db/src/use-cases/get-layer/interfaces.ts) has one new optional property, `filter`. Both `getLayer` and `filterSql` consume the same validated tree. DB resolves its own layer bindings for `getLayer`. For raw SQL the caller supplies trusted bindings. Keep the internal session ID column private to DB.

```ts
const filter = parseFilter({
  op: 'and', terms: [
    { op: 'ids', values: selectedIds },
    { op: '>', field: 'height', value: 50 }
  ]
}, { height: 'number' }, { nulls: 'sql' })

const result = await db.getLayer('buildings', { filter })
```

### Filter stored features before export

**Decision.** Evaluate the entire filter once against the stored layer, including its session IDs and attributes. Both export modes start from exactly the same matching rows. The [OSM export option](../../../autk-db/src/use-cases/get-layer/use-case.ts) changes the representation of the result only.

```ts
const grouped = await db.getLayer('table_osm_buildings', { filter })
const elements = await db.getLayer('table_osm_buildings', { filter, osmElements: true })
```

For example, the [existing fixture](../../../autk-db/test/get-layer-osm-elements.test.ts) associates ways 201 and 202 with building 201. Selecting the stored building by its session ID returns one grouped feature by default. Element export returns both ways with their own tags and IDs. The ways have different heights. Neither is individually retested against the filter.

- Compile the same condition for both branches of [the layer queries](../../../autk-db/src/use-cases/get-layer/queries.ts). In the OSM query, apply it inside `source_rows` before `LATERAL json_each`. Do not filter expanded tags or newly allocated element IDs.
- An ID leaf always refers to stored feature session IDs. An application starting from a selected exported element must resolve its parent explicitly. The semantic `building_id` is distinct from the parent's session ID.
- Preserve the existing fallback when element metadata is unavailable. Export only the filtered rows in the default representation. Never drop the filter on fallback.
- Test both modes with an omitted filter, empty IDs, a matching parent, a rejected parent, combined AND and OR conditions and invalid IDs. Verify that toggling `osmElements` changes output granularity without changing parent membership.

## Acceptance

The [DB parity tests](../../../autk-db/test/predicate-sql.test.ts) use [the existing Node DuckDB setup](../../../autk-db/test/selection-sql.test.ts). Compare each row's truth value and final sorted keys with A under both policies. Include quotes in names and values, NULL, negative decimals, field collisions, nested NOT and an out-of-schema field. Verify invalid input issues zero queries.

The [headless example](../../../examples/analytical-workflows/02-query.mjs) checks both DB paths against Core. Application migrations belong to Group G. For each migrated app, execute old and candidate queries in tests against one snapshot. Compare IDs, grouped totals and membership before sampling. Check EXPLAIN for duplicate scans introduced by calculated aliases. Retain [the four TaxiVis scopes](../03-ANALYTICAL-WORKFLOWS.md#keep-view-scope-separate-from-predicate-semantics).
