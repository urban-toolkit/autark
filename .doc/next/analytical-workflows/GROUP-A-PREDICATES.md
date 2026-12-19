# A. Shared predicates and JavaScript evaluation

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Truth tables](PREDICATE-CONTRACT.md) · [SQL consumer](GROUP-B-SQL.md)

**Implemented on `feat/core-filters`.** Core owns the portable vocabulary, validation, and pure evaluation. Group B translates the same validated tree in DB. No SQL, DOM or chart configuration enters Core.

## Unified filter decision

Use one Core filter tree for session identity and attribute conditions. An `{ op: 'ids', values: ids }` leaf accepts validated `AutkId` values. Compose it with attribute leaves using AND, OR and NOT. An empty ID list matches no features. An omitted filter leaves the population unrestricted. Resolve identity against the target population and reject unsupported identity bindings. Keep session IDs out of durable URLs. Spatial integration can follow after the semantics of place and flow evaluation are defined.

## Audit and compatibility

[Core valueAtPath](../../../autk-core/src/utils-data.ts) already resolves nested and literal dotted keys. [Plot](../../../autk-plot/src/transforms/filter.ts) combines conditions with AND, stringifies equality operands and converts ordered operands with Number. [Chronicles](../../../usecases/src/urban-chronicles/lot-filter-model.ts) supports nested logic, while [TaxiVis](../../../usecases/src/taxivis/sql.ts) uses derived attributes and clamped bins. These preexisting paths remain unchanged.

Keep Plot's current filter path. For example, explicit null can satisfy `<= 0` in Plot. In the typed API it is unknown in SQL mode and false in false-at-leaf mode. Do not reinterpret saved Plot configurations or coerce numeric-looking category codes.

## Core API and implementation

The [implementation](../../../autk-core/src/predicate.ts) exports `parseFilter`, `evaluateFilter` and the types `Filter` and `ParsedFilter` through [Core’s entry](../../../autk-core/src/index.ts). The call separates validation from repeated evaluation.

```ts
const fields = { area: 'number', use: 'string' } as const
const filter = parseFilter({
  op: 'and', terms: [
    { op: 'range', field: 'area', min: 2000, max: 5000, upper: 'closed' },
    { op: 'not', term: { op: 'in', field: 'use', values: ['09'] } }
  ]
}, fields, { nulls: 'false-at-leaf' })

const row: Record<string, number | null> = { area: 3000, use: null }
const truth = evaluateFilter(filter, { read: field => row[field] }) // true
```

## Implementation checklist

The [Core tests](../../../autk-core/test/predicate.test.ts) run without DB, DOM, or GPU dependencies.

- **Validation.** `parseFilter(input, fields, { nulls })` snapshots and freezes the expression and referenced field kinds. Validation reports the failing tree path. The limits are 64 levels, 4,096 nodes, and 1,000,000 literals across the tree. Tests cover the boundaries and a translated [Chronicles URL fixture](../../../usecases/test/urban-chronicles-lot-filters.test.ts).
- **Evaluation.** `evaluateFilter(filter, { read, autkId })` returns `true | false | null`. Supply a valid session ID whenever `filter.usesIds` is true. Membership lists are indexed lazily. Keep only true at the selection boundary. See the [filter contract](PREDICATE-CONTRACT.md#unified-filter-contract).
- **Collections.** The [local example](../../../examples/analytical-workflows/01-local.mjs) selects existing features, maps them to IDs, and resolves positions with `FeatureIndex`. The [shared example adapter](../../../examples/analytical-workflows/ranges.mjs) preserves input order and references without assigning IDs. No additional collection helpers are exported.
- **Compatibility.** Existing Plot filters retain their conversion rules. The [six-lot fixture](LIBRARY-INVENTORY.md#a-reproducible-example) selects A, C, F under false-at-leaf and A, F under SQL semantics. Group B must compare DuckDB results against the same fixture, including per-row unknowns.

### Verification

```sh
npm exec -- vitest run autk-core/test/predicate.test.ts autk-core/test/feature-identity.test.ts
npm run test:browser -w autk-plot -- filter-topk
make verify
```

Run the [headless and browser examples](../../../examples/analytical-workflows/README.md#verify) after rebuilding the packages. Keep validation limits under review as larger saved expressions and selections become available.
