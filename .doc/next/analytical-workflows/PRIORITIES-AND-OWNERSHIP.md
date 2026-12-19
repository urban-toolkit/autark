# What to implement first and where it belongs

[Application inventory](ANALYTICAL-INVENTORY.md) · [Current library examples](LIBRARY-INVENTORY.md) · [Predicate contract](PREDICATE-CONTRACT.md)

**Decision.** [Group A](GROUP-A-PREDICATES.md) owns the common model and evaluator in Core. [Group B](GROUP-B-SQL.md) owns SQL generation in DB. The application owns scope and synchronization. The fixtures below detail the predicate work within the [seven-group roadmap](../03-ANALYTICAL-WORKFLOWS.md#implementation-roadmap). Groups A and B implement the shared APIs. Consumer migrations are planned for Group G.

## The architectural decision

Consider one request from an editor: `F1 AND NOT F2`. F1 selects lot areas from 2,000 through 5,000 and F2 selects land use 09. The [six-lot example](LIBRARY-INVENTORY.md#a-reproducible-example) shows how one missing category changes the answer.

| Question | Owner | Concrete responsibility |
| --- | --- | --- |
| What do F1 and F2 mean? | Chronicles | Resolve editor IDs, enforce allowed attributes and retain the original expression for sharing. |
| What is a valid comparison? | Core | Check operator, field type, bounds, nesting and the missing-value policy. |
| How does it run in DuckDB? | DB | Bind logical fields to trusted columns and generate quoted SQL. |
| How does it run on loaded JS rows? | Plot for legacy behavior, Core for typed evaluation | Preserve current coercion for existing callers. Compare typed evaluation using explicit field readers. |
| Which rows are eligible? | Application | Choose year, geography, linked filters, sampling stage and whether to keep a parent's full measure. |
| Which features should be highlighted? | Application and Map | Resolve matching domain keys against the current layer. Send session IDs to Map. |
| Does the scene change? | Application and Compute | Rebuild the scene only for a scenario edit. A display filter can operate on the results. |

### Core or DB?

Core owns the shared representation because applications must be able to express and evaluate a condition without a database. DB owns identifier binding, quoting and SQL-specific execution. Plot retains its existing conversion rules for existing callers. This split avoids importing DB into Plot or introducing a second predicate grammar in DB. It adds a Core compatibility obligation, so Group A includes downstream type and package checks.

## Priority 1 — prove what each view should contain

### TaxiVis — five trips, four answers

Use a pickup window of 09:00 through 10:00, excluding the end. Brush fare bin 39 and a scatter rectangle covering distance 1–3 and tip 1–4. All five trips pass the spatial and query-level filters. The current [fare configuration](../../../usecases/src/taxivis/sql.ts) has 40 bins of width 2. The last bin starts at 78 and includes overflow.

```sql
WITH trips(id, pickup_t, fare, distance, tip) AS (
  VALUES ('A', TIMESTAMP '2013-01-01 09:00:00', 78, 1, 1),
         ('B', TIMESTAMP '2013-01-01 10:00:00', 82, 2, 2),
         ('C', TIMESTAMP '2013-01-01 09:15:00', 20, 2, 2),
         ('D', TIMESTAMP '2013-01-01 09:30:00', 94, 5, 2),
         ('E', TIMESTAMP '2013-01-01 09:45:00', 99, 3, 4)
), flags AS (
  SELECT id,
    pickup_t >= TIMESTAMP '2013-01-01 09:00:00'
      AND pickup_t < TIMESTAMP '2013-01-01 10:00:00' AS t,
    fare IS NOT NULL AND greatest(0, least(floor(fare / 2), 39)) = 39 AS h,
    distance BETWEEN 1 AND 3 AND tip BETWEEN 1 AND 4 AS x
  FROM trips
)
SELECT list(id ORDER BY id) FILTER (WHERE h AND x) AS series,
       list(id ORDER BY id) FILTER (WHERE t AND x) AS histogram,
       list(id ORDER BY id) FILTER (WHERE t AND h) AS scatter,
       list(id ORDER BY id) FILTER (WHERE t AND h AND x) AS focused
FROM flags
```

| View | Expected trip IDs | Independent assertion |
| --- | --- | --- |
| Hourly series | A, B, E | Two trips at 09:00 and one at 10:00. The series omits the time filter. |
| Histogram | A, C, E | Bin 10 has one trip and bin 39 has two. The histogram omits its own brush. |
| Scatter | A, D, E | D remains available outside the brush. Compare eligible IDs before random sampling. |
| Focused count and export | A, E | Count is two. E exceeds the chart maximum and exactly meets both upper scatter bounds. |

The [TaxiVis fixture](../../../usecases/test/taxivis-filters.test.ts) captures the actual clauses from [the engine](../../../usecases/src/taxivis/engine.ts) before aggregation or sampling. It also checks the CSV and endpoint counts. The [pilot report](GROUP-G-INTEGRATION.md#taxivis-results) records the measured impact of shared predicates.

### Chronicles — verify child matches and parent totals separately

The [query tests](../../../usecases/test/urban-chronicles-query.test.ts) capture the baseline. `plotFilterPredicate` builds the Core expression and `plotFilterSql` supplies the WHERE clause. See [the pilot results](GROUP-G-INTEGRATION.md#urban-chronicles-results).

- Expect A, C, F under the current policy. Check C under single and double negation. Add a quoted building class such as `A'1` and verify only the exact category matches.
- Expect block 7 to remain visible through A. In a separate assertion, sum all lots in retained block 7 and expect 10,500. Summing only matched rows must return 2,500.
- Generate 4,001 eligible lots with distinct BBLs. Identify the last row by the same `ORDER BY hash(bbl), bbl` as the [scatter query](../../../usecases/src/urban-chronicles/data.ts). Give only that lot a matching category. Expect no matching scatter mark and one matching lot in the full query.
- Keep the editor's existing invalid-reference, parentheses, URL round-trip and integer-bound checks. A compiler failure should leave the prior selection in place.

## Priority 2 — prototype the scalar compiler

### Proposed files

| Proposed path | Addition | Verification |
| --- | --- | --- |
| `autk-core/src/predicate.ts` | Unified ID and attribute expressions, field kinds, validation and pure evaluation | Invalid inputs fail before querying. |
| `autk-core/test/predicate.test.ts` | Row truth, ID membership, validation and mixed expressions | Run without DB, DOM or GPU. |
| `autk-db/src/predicate-sql.ts` | Recursive SQL generation using [existing helpers](../../../autk-db/src/utils.ts) | Execute generated fragments on fixture rows. |
| `autk-db/test/predicate-sql.test.ts` | Truth tables, malformed payloads, quoting, numeric boundaries and sorted IDs | Compare against hand-checked results under both policies. |
| `autk-db/src/index.ts` | Export the agreed entry point when consumers need the package API | Check generated declarations and packed consumers. |

Test the pure evaluator in Core. Import it from `@urban-toolkit/autk-core` in DB parity tests. Applications import SQL compilation from `@urban-toolkit/autk-db`.

### Proposed call

Separate logical types from physical bindings. The application supplies both. A URL can supply an expression only. The compiler returns a condition without a WHERE keyword.

```ts
const fields = { area: 'number', use: 'string' } as const
const columns = { area: 'lotarea', use: 'landuse' } as const

const expression = {
  op: 'and',
  terms: [
    { op: 'range', field: 'area', min: 2000, max: 5000, upper: 'closed' },
    { op: 'not', term: { op: 'in', field: 'use', values: ['09'] } }
  ]
} as const

const filter = parseFilter(expression, fields, { nulls: 'false-at-leaf' })
const where = filterSql(filter, columns)
```

The expected fragment is `(coalesce("lotarea" BETWEEN 2000 AND 5000, false) AND (NOT coalesce("landuse" IN ('09'), false)))`. Under `sql` mode omit both coalesces.

### How the compiler would work

1. Resolve a field only if it is an own property of the trusted schema. Validate the entire decoded expression before execution. Reject unknown operators and fields, incompatible literals, reversed ranges or ranges missing both bounds, nonfinite numbers, empty attribute membership lists and empty groups. Omit a cleared filter. Compile `{ op: 'ids', values: [] }` as a false leaf within the tree.
2. Bound nesting, total nodes and membership values on decoded input. Start with test limits and measure representative links before fixing public limits. Chronicles already caps its editor at 512 tokens. Tokens and tree nodes have different counts.
3. Compile numeric comparisons, ranges and category membership first. Include typed equality, explicit null checks and open bounds in the fixture suite. Resolve a calculated value such as `fare_per_mile` via a trusted projection with a column alias. Never accept raw expressions as field names.
4. Apply the chosen null policy to ordinary leaves. Parenthesize each group and each NOT. Use SQL `IS NULL` and `IS NOT NULL` directly for missing-value tests. For SQL semantics, keep the unknown state until the final WHERE evaluation.

The following internal TypeScript excerpt shows the proposed membership branch after validation. It uses the real DB helper names.

```ts
import { quoteSqlIdentifier, quoteSqlLiteral } from './utils'

function membership(column: string, values: readonly string[],
                    nulls: 'false-at-leaf' | 'sql'): string {
  if (values.length === 0) throw new RangeError('Empty membership list')
  const field = quoteSqlIdentifier(column)
  const literals = values.map(quoteSqlLiteral).join(', ')
  const leaf = field + ' IN (' + literals + ')'
  return nulls === 'false-at-leaf' ? 'coalesce(' + leaf + ', false)' : leaf
}
```

For `membership('bldgclass', ["A'1"], 'sql')` expect `"bldgclass" IN ('A''1')`. The schema must authorize the column before this function runs. Quoting alone cannot decide which fields a caller may query.

## Priority 3 — integrate one consumer at a time

| Consumer | Proposed edit | Keep locally | Decision criterion |
| --- | --- | --- | --- |
| [Chronicles editor](../../../usecases/src/urban-chronicles/lot-filter-model.ts) | Have the parser build an expression for each F-number. A scatter rectangle becomes AND of two ranges. Compile using false-at-leaf semantics. | Editor syntax, default AND, validation messages, URL encoding and history scope | Old and candidate queries return identical lot, block and neighborhood IDs and totals. |
| [TaxiVis SQL](../../../usecases/src/taxivis/sql.ts) | Start with ordinary attribute ranges. Next compare scatter rectangles. Use a named projection for derived fields only if needed. | Region tables, flow direction, time, recurrence, clamped bins, sampling and view scope | All four populations and grouped counts agree. Compare DuckDB plans for extra scans. |
| [Plot matcher](../../../autk-plot/src/transforms/filter.ts) | Exercise the proposed Core evaluator in tests. Compare the same rows against DuckDB. | Legacy coercion, unknown-field errors, transform order, top-k and provenance | Promote only for a real JS use case. Keep existing callers on legacy semantics. |

Run old and candidate paths against the same fixture relation in tests. Avoid doubling production queries. For JS evaluation in SQL mode, a comparison can return true, false or unknown. In particular, JS `!null` returns true while SQL `NOT NULL` evaluates to unknown. A small truth-table test should catch an accidental conversion.

```ts
type Truth = boolean | null
const negate = (v: Truth): Truth => v === null ? null : !v
const keep = (v: Truth) => v === true
const falseAtLeaf = (v: Truth) => v ?? false

keep(negate(null))              // false
keep(negate(falseAtLeaf(null))) // true
```

AND must return false if any child is false, otherwise unknown if any child is unknown. OR must return true if any child is true, otherwise unknown if any child is unknown. Add all nine two-input combinations for both operators.

## Other consumers and follow-ups

These checks belong in the baseline phase even when a consumer keeps its current implementation.

| Case | Fixture and expected outcome | Proposed ownership |
| --- | --- | --- |
| [Urbane nested matches](../../../usecases/src/urbane/src/db.ts) | Run the [building query](LIBRARY-INVENTORY.md#a-spatial-join-can-change-the-meaning-of-a-filter) with zero, one and two matching names. Add an apostrophe in a name. Each eligible building appears once. | Keep EXISTS and JSON traversal in Urbane. Consider extracting shared scalar membership only if it simplifies a real query. |
| [Pulse temporal bins](../../../usecases/src/urban-pulse/heatmap.ts) | Three events have local hours 0, 0 and 23. Expect two, zero and one event for requests 0, 12 and 23. Reject 24 before SQL. Check the selected city and raster extent. | Pulse maps hour, day of week and month to trusted columns. DB builds the heatmap. A single equality does not justify migration by itself. |
| [Pulse linked brushes](../../../usecases/src/urban-pulse/app.ts) | An overview containing A and B and a similarity selection containing B and C yield B. Clearing similarity restores A and B. An active empty brush yields no pulses. | Keep reference selection, city scope, distance and ranking in Pulse. |
| [Shadows deltas](../../../usecases/src/shadows/engine/scenarios.ts) | In accumulated mode, four valid in-region cells have deltas 30, 31, 60 and 61 minutes. Three exceed 30 and one exceeds 60. Add an invalid cell and an out-of-region cell. Display changes must preserve the metrics. | Retain the raster mask, strict thresholds, valid-area denominator and attribution in Shadows. |

**Later work.** Compare shared quoting needs after the scalar trial. Revisit temporal types only with a defined time zone and calendar policy. Keep TaxiVis grid assignment separate from Pulse neighborhood smoothing. Defer a generic dashboard coordinator, GPU predicate execution and automatic lineage or scoring rules until equivalent use cases justify them.

## Review checkpoints

1. Accept the baseline fixtures and document intentional differences. No production query changes are needed for this checkpoint.
2. Review the Core schema and DB column bindings separately. Run the compiler and JS comparison tests before changing a public API.
3. Review Chronicles and TaxiVis independently. Check missing values, samples, totals and query plans. Keep the old implementation until its replacement passes.
4. If Core gains exports, verify dependent packages. Run `make verify` and `make package-validate` plus the affected Plot and use-case browser suites. Record which consumers adopted the API and which retained specialized implementations.
