# Unified filter contract

[Inventory](ANALYTICAL-INVENTORY.md) · [Workflow roadmap](../03-ANALYTICAL-WORKFLOWS.md)

**Implementation baseline for Groups A and B.** This page distinguishes legacy behavior from the shared semantics. Core implements `parseFilter` and `evaluateFilter`. DB implements `filterSql` and optional vector filtering through `getLayer`. A predicate answers whether one eligible record passes a condition. The caller chooses the records, evaluation stage, grouping and measure.

## Existing behavior to preserve

| Source | Conditions | Missing values and conversions |
| --- | --- | --- |
| [Plot](../../../autk-plot/src/transforms/filter.ts) | AND over `==`, `!=`, `>`, `>=`, `<`, `<=`, `in`, `not-in` | Equality compares string forms. Membership checks for a non-null, defined value before comparing string forms. Ordering converts both operands with `Number` and requires finite results. |
| [Chronicles](../../../usecases/src/urban-chronicles/lot-filter-model.ts) | Inclusive integer histogram ranges, finite scatter rectangles, string lists and nested logic | Each condition uses `coalesce(..., false)` before negation. A rectangle is one condition over both axes. |
| [TaxiVis](../../../usecases/src/taxivis/sql.ts) | Numeric ranges, binned and rectangular brushes, derived values and time | SQL comparisons propagate unknown. Histograms and mean series explicitly exclude null measures. A fare-per-mile value can be absent even on a valid trip. |
| [Urbane](../../../usecases/src/urbane/src/db.ts) | Any spatial match whose neighborhood name belongs to a list | A missing name cannot satisfy the inner membership test. One passing match suffices. |
| [Pulse](../../../usecases/src/urban-pulse/heatmap.ts) | Integer equality in a validated temporal column | Null bins fail the SQL WHERE condition. Empty valid bins and invalid indices have different outcomes. |

### Cases that distinguish the semantics

These are expected outcomes from reading the current implementations. The baseline tests should exercise them on actual records. Plot examples refer to the value reaching the matcher.

| Input and expression | Expected outcome | Consequence |
| --- | --- | --- |
| Plot receives `null` for `x <= 0` | Passes because `Number(null)` is zero | A SQL comparison against NULL would drop this row. |
| Plot receives `undefined` for `x <= 0` | Fails the finite check | Test absent and explicitly null fields separately. |
| Plot compares number `1` to string `"1"` or `"01"` for equality | Only the first comparison passes | Preserve category spelling and leading zeros. |
| Plot receives `null` for `x not-in ["09"]` | Passes | SQL NOT IN on NULL remains unknown. |
| Chronicles evaluates `NOT (landuse IN ('09'))` on NULL | Passes | Moving coalescing outside NOT loses the row. |
| TaxiVis evaluates a histogram brush on a value above the display maximum | Passes if the last bin is included | Preserve the same bin computation for display and selection. |
| Urbane sees two matching neighborhoods for one building | One building passes | Preserve existential semantics and cardinality. |
| Pulse restores a cleared brush or an active empty brush | Cleared allows upstream candidates. Empty selects none. | Absence and an empty result need separate representations. |

## Unified filter contract

A filter is a tree of data. Validate the complete tree against an application-approved field schema and an explicit null policy before evaluation. Parse serialized expressions again on receipt. The application supplies scope and bindings. DB owns SQL generation.

| Expression | Validation and result |
| --- | --- |
| Omitted filter | No restriction. A UI clear action can remove the filter. |
| `ids` | Match the top-level session `autkId` in a known population. Require nonnegative safe integers, including zero. Duplicates have no effect. Empty values yield false. A missing identity binding is an error. |
| `==`, `!=` | Compare like-typed strings, finite numbers, or booleans. Preserve leading zeros and case. |
| `>`, `>=`, `<`, `<=` | Numeric fields and finite numeric operands only. |
| `range` | Require `min` or `max` or both. Reject reversed bounds. Proposed defaults for `lower` and `upper` are `closed`. Allow `open` independently on each supplied bound. Equal closed bounds match a point. An open endpoint at equal bounds yields an empty interval. |
| `in`, `not-in` | Require a nonempty list of strings or finite numbers matching the field type. Reject null entries. Treat each operator as one comparison. |
| `is-null`, `is-not-null` | Absent and explicitly null values count as missing. Return a definite Boolean. |
| `and`, `or`, `not` | Require nonempty `terms` for groups and exactly one `term` for negation. Reject unsupported operators and malformed nodes even in unreachable branches. |

### Missing values and negation

Choose `sql` or `false-at-leaf` explicitly. Under `sql`, comparisons on missing values yield unknown. NOT preserves unknown. False dominates AND and true dominates OR. Otherwise any unknown operand produces unknown. Under `false-at-leaf`, convert an unknown comparison to false before combining terms. Only true survives final selection.

| Missing `use` | `sql` | `false-at-leaf` |
| --- | --- | --- |
| `use in ['09']` | unknown | false |
| `use not-in ['09']` | unknown | false |
| `not (use in ['09'])` | unknown | true |
| `is-null(use)` | true | true |

Preserve explicit negation in Chronicles. Rewriting it to a negative membership leaf would drop lot C. Apply the same distinction to `!=` and negated equality. Keep Plot's legacy coercion rules on its existing path.

### Bindings and validation

- Resolve logical fields through trusted own entries. Supply separate JS readers and SQL projections for nested paths, literal dotted keys, and derived columns. Reject unknown fields, invalid scalar types, nonfinite numbers, and executable expressions. Test missing values separately from invalid types.
- Bound depth, total nodes, and total literal counts before recursive evaluation. Test each limit and the first rejected value. Calibrate limits with existing saved expressions and large selections before publishing defaults. Failed validation must leave the last valid state intact.
- An ID list is local to its session and population. Resolve durable keys on reload. For grouped buildings evaluate the complete tree against stored parents before [OSM export](GROUP-B-SQL.md#filter-stored-features-before-export). Keep spatial selection APIs separate.
- Compare row truth, sorted domain keys with multiplicity, counts, and grouped measures over the same eligible rows. Check exact integers and document floating-point tolerances. Compare eligibility before sampling and preserve provenance.

## Ownership and migration

The [ownership decision](PRIORITIES-AND-OWNERSHIP.md#core-or-db) separates validation from SQL compilation. The [library guide](LIBRARY-INVENTORY.md#a-reproducible-example) shows how each null policy changes the matching rows.

- **Placement.** DB owns SQL compilation and quoting. Plot owns compatibility with its current filters. [Core](GROUP-A-PREDICATES.md) supplies shared types and JS evaluation. [DB](GROUP-B-SQL.md) consumes Core without introducing a second grammar. A shared type alone cannot guarantee identical results.
- **Scope.** Begin with IDs, numeric fields, string categories, and Boolean equality. Treat time zones, recurrence, calendar arithmetic, nested collection traversal and calculated fields as separate design questions. An app can expose a derived scalar through a named column.
- **Exclusions.** Spatial joins, aggregation, sampling, ranking, raster operations and view synchronization retain their current owners. Apply a predicate to their inputs or outputs only when the caller specifies that stage.
- **Migration gate.** Run the current and candidate implementations against identical fixtures. Resolve every membership or aggregate difference before migrating a consumer. Record intentional differences with a compatibility test.
