# 3. Preserve the analytical question from brush to database

[Takeaways](AUTARK-TAKEAWAYS.md) · [Coordination](02-COORDINATION.md) · [Next — plots](04-PLOT-INTERACTIONS.md)

**Decision.** Prototype an attribute predicate compiler in `autk-db` next to `selectionSql`. Use a small typed expression tree. The app chooses which predicates apply to a given view. Keep the expression model in DB until a second execution backend justifies moving it to core.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| TaxiVis and Chronicles compile interactive attribute predicates independently | Missing library capability | Prototype a typed attribute predicate compiler in `autk-db`. The existing spatial `selectionSql` covers a different predicate type. |
| The same filter has different scope in different views | Application responsibility | Keep self-filter exclusion, parent aggregate policy, overflow bins and time recurrence in the apps. Test exact row membership before migrating either compiler. |
| A compiler change could alter results for missing values | Migration risk | Preserve each app's existing null policy and pin it with fixtures. The examples show why the proposed compiler needs explicit semantics. |

## Existing capability and missing step

[TaxiVis](../../usecases/src/taxivis/sql.ts) supplies a trip schema to [selectionSql](../../autk-db/src/selection-sql.ts). A drawn region or directed flow becomes a predicate. That capability already solves a difficult spatial problem. Attribute filtering follows a second path through handwritten conditions for fare, duration, overflow bins and recurring time.

**Current API example.** This reduced TaxiVis example compiles a neighborhood selection for pickup records. The field layout is controlled by the application.

```ts
import { NamedSelection } from '@urban-toolkit/autk-core'
import { selectionSql } from '@urban-toolkit/autk-db'

const area = new NamedSelection('Pickup area', '#2468ab')
area.addPlace({ kind: 'feature', layer: 'neighborhoods', id: 7 })
export const pickup = selectionSql(area, {
  pickup: { location: ['px', 'py'], links: { neighborhoods: 'pu_nbhd' } }
}, { at: ['pickup'] })
```

[Chronicles](../../usecases/src/urban-chronicles/lot-filter-model.ts#L48) validates attributes, condition IDs, numeric ranges, category lists, parentheses and Boolean precedence. It needs to evaluate a predicate against all eligible rows while a scatterplot shows only a sample. Applying [plot filters](../../autk-plot/src/api.ts) to that sample would silently change the population.

## Proposed API

The proposed function accepts typed field names and a trusted mapping to columns. For calculated fields, the app first defines a relation with explicit aliases such as `duration_minutes`. The public filter payload contains no executable SQL.

```ts
type Expr<N extends string, C extends string> =
  | { op: 'range'; field: N; min?: number; max?: number; upper: 'open' | 'closed' }
  | { op: 'in'; field: C; values: readonly string[] }
  | { op: 'and' | 'or'; terms: readonly Expr<N, C>[] }
  | { op: 'not'; term: Expr<N, C> }

declare function predicateSql<N extends string, C extends string>(
  expr: Expr<N, C>,
  schema: { numeric: Record<N, string>; category: Record<C, string> },
  options: { nulls: 'false-at-leaf' | 'sql' }
): string

export const where = predicateSql<'lotarea', 'landuse'>({
  op: 'and', terms: [
    { op: 'range', field: 'lotarea', min: 2000, max: 5000, upper: 'closed' },
    { op: 'not', term: { op: 'in', field: 'landuse', values: ['09'] } }
  ]
}, {
  numeric: { lotarea: 'lotarea' }, category: { landuse: 'landuse' }
}, { nulls: 'false-at-leaf' })
```

Lower bounds are inclusive in this first design. Omit one bound for an open-ended range. Reject a range with no bounds, reversed bounds, nonfinite values or invalid operators. Validate field membership at runtime, even for a serialized TypeScript object. Quote identifiers and literals with the existing [DB utilities](../../autk-db/src/utils.ts). Reject empty logical groups and membership lists. Explicitly represent an empty result with an application-level false condition. Keep a cleared filter outside the tree.

### Why nulls need a visible policy

For the example above, the last column shows whether a SQL WHERE clause keeps each row.

| Area | Land use | False at each leaf | SQL three-valued logic |
| ---: | --- | --- | --- |
| 2,000 | 01 | Keep | Keep |
| 5,000 | 09 | Drop | Drop |
| 3,000 | Missing | Keep | Drop |
| Missing | 01 | Drop | Drop |

With Chronicles' current policy, membership of a missing value is false before applying NOT. With SQL null propagation, NOT unknown remains unknown. A compiler that wraps only the final expression in `coalesce` changes the third row. Use this fixture to pin the behavior.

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

## Implementation roadmap

1. **Record exact outputs.** Extend [lot filter tests](../../usecases/test/urban-chronicles-lot-filters.test.ts) and [TaxiVis selection tests](../../usecases/test/taxivis-selection.test.ts) with null, overflow, quoted categories, unsampled matches and nested NOT cases. Save sorted row IDs, grouped totals and visible context.
2. **Implement the compiler.** Start with scalar columns, explicit null policy and Boolean composition. Reuse the [selection SQL tests](../../autk-db/test/selection-sql.test.ts) as a pattern. Validate decoded inputs before issuing queries. Bound expression depth and term count for URL-derived data.
3. **Dual-run one consumer at a time.** Preserve the Chronicles expression editor. Translate its validated conditions to the tree and compare old and new SQL outputs on the same relation. Next compare TaxiVis' four views. Check query plans for unnecessary scans.
4. **Decide what to generalize.** Ship only if row membership and aggregate semantics agree. Retain specialized time recurrence, flow direction, histogram binning and lineage inference in the apps. Defer an automatic dashboard filter coordinator until another implementation demonstrates identical scope rules.
