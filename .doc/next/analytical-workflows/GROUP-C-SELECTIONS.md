# C. Consistent selection protocols

[Roadmap](../03-ANALYTICAL-WORKFLOWS.md) · [Data flow](DATA-FLOW-AND-SYNCHRONIZATION.md)

**Implemented on `feat/selection-protocol`.** The existing Map and Plot methods and events carry the necessary information. The application chooses which population to query. No package API or dependency changed.

## Audit and compatibility

- [Core SelectionData](../../../autk-core/src/event-emitter.ts) carries a generic ID array. [FeatureIndex](../../../autk-core/src/feature-identity.ts) translates positions and session IDs. [NamedSelection](../../../autk-core/src/selection.ts) carries semantic place IDs, rings and directed flows. A neighborhood key of 7 can be a DB value even when its feature has a different session ID.
- [Map](../../../autk-map/src/map.ts) accepts session IDs for selection, hover and skipping. Explicit component operations address rendering components. [Plot](../../../autk-plot/src/plot.ts) accepts session IDs, optional shares and separate brush extents. [Plot provenance](../../../autk-plot/src/types-provenance.ts) retains contributions of grouped marks.
- [Pulse](../../../usecases/src/urban-pulse/app.ts) already distinguishes an active filter with zero matches from a cleared filter. [Chronicles](../../../usecases/src/urban-chronicles/data.ts) evaluates predicates over a larger population than the scatter sample. A plain array cannot communicate either distinction.

## Unified filtering

A concrete selection can become a Core filter leaf with `{ op: 'ids', values: ids }`. Reuse the same filter tree for identity and attributes in DB. The adapter below describes interaction state, including clear and spatial intent. It does not define a separate query language.

## Application adapter

An application adapter can capture two facts at brush end. Plot supplies the IDs of marks it selected. The application maps the data bounds to area and height and validates the rectangle with Core. Changing the population reuses this snapshot. A cleared extent is `null`. Missing numeric axes on an active brush are invalid.

| Intent | Representation | Effect |
| --- | --- | --- |
| Clear | `{ kind: 'clear' }` | Omit the DB filter and clear visual highlights. |
| Sample | `{ kind: 'features', ids }` | Match only the IDs reported by Plot. An empty list matches no records. |
| Full source | `{ kind: 'predicate', filter }` | Evaluate the rectangle over the eligible source, including unplotted lots. |
| Spatial | Existing `NamedSelection` | Bind places and directed flows to a table layout through `selectionSql`. |

The application defines the first three cases. Spatial requests already have a distinct type. Keep them separate from the lot adapter. Compile spatial intent before awaiting a query, or copy the places and flows to isolate an outstanding request from later edits.

```js
const snapshot = brushSnapshot(event)
const intent = selectionIntent(snapshot, scope)
const filter = filterFor(intent)
const result = await db.getLayer('lots', { filter })
```

A user-drawn brush stays with its source plot. Sending `setSelection` back to the source replaces the brush with an external highlight. Update only the other views during a brush or scope change. A preset or clear action deliberately replaces the source selection. For grouped marks, pass both `event.selection` and `event.shares` to compatible receiving plots.

The application binds a channel to a particular population. For a cleared filter show all eligible rows. For an active empty filter show none. Both may use `setSelection([])` for zero highlights. To hide rows in Map, send excluded IDs to `setSkipped`. Preserve grouped shares in the original Plot event when linking plots. Reuse `NamedSelection` directly for existing spatial workflows.

Do not replace positional APIs silently or reinterpret a semantic place key as a session ID. Serialize durable domain keys or validated condition values. On reload resolve keys only after loading. Define missing-key handling per application. Pulse clears a previously nonempty brush if no saved keys survive.

## Verification

- [Map picking](../../../autk-map/test/picking-skipped.test.ts) and [Plot identity](../../../autk-plot/test/feature-identity.browser.ts) cover reordered subsets, skipped geometry and absent IDs. No highlight can move to a neighbor.
- Check [brush extents](../../../autk-plot/test/brush-extent.browser.ts) and [DB predicates](../../../autk-db/test/predicate-sql.test.ts). For a sampled view, verify that a brush matching no visible marks can still match records in the full source. Clearing the brush should restore the eligible population.
- Check [Pulse brush restoration](../../../usecases/test/browser/urban-pulse-brush-pipeline.browser.ts) and [TaxiVis directed flows](../../../usecases/test/taxivis-selection.test.ts). No extra history entry or echo. Existing callers require no new imports.
