# Public API alignment review

[Analytical workflows](03-ANALYTICAL-WORKFLOWS.md) · [Module boundaries](../archive/analytical-workflows/MODULE-INTEROPERABILITY.md) · [Coordination](02-COORDINATION.md)

**Decision for this cycle.** Preserve existing public names, signatures, and behavior. Reuse existing operations first. Add a public API only when a concrete application needs functionality that existing methods cannot adequately provide. Keep experimental helpers local until that need is clear.

This review is a reference for future API work. The alternative names below are observations only. No renames, aliases, or deprecations are scheduled.

## 1. Interaction methods

[Map](../../autk-map/src/map.ts) addresses a layer within a scene. [Plot](../../autk-plot/src/plot.ts) addresses one chart. Both use session `AutkId` values for feature interactions. Plot can also accept optional shares for grouped marks.

| Operation | Map | Plot |
| --- | --- | --- |
| Highlight features | `setSelection(layer, ids)` | `setSelection(ids)` |
| Clear highlights | `setSelection(layer, [])` | `setSelection([])` |
| Hover | `setHover(layer, ids)` | `setHover(ids)` |
| Clear hover | `setHover(layer, [])` | `setHover([])` |
| Hide features | `setSkipped(layer, ids)` | No equivalent mask |
| Clear the feature mask | `setSkipped(layer, [])` | No equivalent mask |
| Position the brush | No equivalent chart brush | `setBrushExtent(extent)` |
| Clear the brush | No equivalent chart brush | `setBrushExtent(null)` |

Preserve the extra layer argument in Map. Empty arrays clear visual state. At the query boundary an active empty ID filter matches zero records, while an omitted filter leaves the population unrestricted. Keep that distinction in application state.

## 2. Interaction events

[Map events](../../autk-map/src/types-events.ts) and [Plot events](../../autk-plot/src/types-events.ts) share [Core selection data](../../autk-core/src/event-emitter.ts). Both expose `event.selection`.

| Gesture or state | Map | Plot |
| --- | --- | --- |
| Click | `MapEvent.CLICK` | `PlotEvent.CLICK` |
| Hover | `MapEvent.HOVER` | `PlotEvent.HOVER` |
| Rectangular brush | — | `PlotEvent.BRUSH` |
| Horizontal brush | — | `PlotEvent.BRUSH_X` |
| Vertical brush | — | `PlotEvent.BRUSH_Y` |
| Named spatial selection | `MapEvent.NAMED_SELECTION` | — |

A map layer and a plot sharing the same feature identities can link highlights directly.

```typescript
map.events.on(MapEvent.CLICK, event => {
    if (event.layerId === 'buildings') plot.setSelection(event.selection);
});

plot.events.on(PlotEvent.CLICK, event => {
    map.setSelection('buildings', event.selection);
});
```

When linking hover, ignore Map events with `source === 'api'` to avoid echoing programmatic updates. Resolve durable keys first when the views use different session identities. Preserve Plot shares when forwarding grouped selections between compatible plots.

## 3. Data operations

| Task | [DB](../../autk-db/src/db.ts) | Map | Plot | [Compute GPGPU](../../autk-compute/src/pipelines/gpgpu/gpgpu.ts) and [Render](../../autk-compute/src/pipelines/render/render.ts) |
| --- | --- | --- | --- | --- |
| Supply vector data | `loadGeojson()` | `loadCollection()` | Constructor configuration | `run()` inputs |
| Obtain a collection | `getLayer()` | — | — | `run()` result |
| Update existing data or display | `updateTable()` | `updateThematic()`, `updateRaster()` | `updateCollection()` | Run again with updated inputs |
| Remove a layer | `removeLayer()` | `removeLayer()` | — | — |
| Execute analysis | `rawQuery()`, `spatialQuery()` | — | — | `run()` |

A dash means there is no directly comparable operation in this workflow. Keep names that communicate different responsibilities. A database write changes stored data. A thematic refresh updates display values. Replacing plot data can change bins, domains, and provenance. Compute evaluates the supplied inputs.

## 4. Naming differences worth revisiting

| Existing method | Possible alternative | Review consideration |
| --- | --- | --- |
| `setSkipped()` | `setHidden()` | Visibility may be easier to discover under “hidden.” Check picking and rendering semantics before considering a change. |
| `loadGeojson()` | `loadGeoJson()` | Review acronym casing across formats together. |
| `setComponentSelection()` | `setSelectionComponents()` | Puts the component qualifier last, as in `setSkippedComponents()`. |
| `setSkippedComponents()` | `setComponentSkipped()` | Puts the component qualifier first, as in `setComponentSelection()`. |
| `updateThematic()` | `updateThematicValues()` | More explicit about what changes. Check actual usage before adding length. |

The two component alternatives represent mutually exclusive naming conventions. Applying both would preserve the inconsistency. Keep both current methods and document that component indices and feature IDs address different units.

## 5. Proposed analytical operations

The [Core proposal](../archive/analytical-workflows/GROUP-A-PREDICATES.md) and [DB proposal](../archive/analytical-workflows/GROUP-B-SQL.md) define the intended semantics. Group A implemented `parseFilter` and `evaluateFilter`. Group B implemented `filterSql` and the optional `getLayer` filter. The collection helpers remain candidates for review.

| Owner | Candidate | Purpose |
| --- | --- | --- |
| Core | `parseFilter()` | Validate a reusable filter against a schema and missing-value policy. |
| Core | `evaluateFilter()` | Test one record. |
| Core | `filterCollection()` | Return matching features in source order with identities preserved. |
| Core | `matchingIds()` or `nonMatchingIds()` | Obtain one side of a filter for visual state. |
| Core | `partitionIds()` | Obtain matching and excluded IDs in one traversal when both are needed. |
| DB | `filterSql()` | Compile a validated filter using trusted bindings. The name follows the existing [`selectionSql()`](../../autk-db/src/selection-sql.ts). |
| DB | `getLayer(name, { filter })` | Filter stored features before export. Omitting the option preserves current behavior. |

Compare the ID helpers in real consumers before exporting any of them. A caller that only needs matches should be able to avoid allocating the complement. An application needing both sets should be able to avoid evaluating each row twice.

### Applying one filter across modules

This sketch uses proposed helpers alongside existing view methods. It assumes the filter owns the map's entire skip mask and the views share one identified collection.

```typescript
const { matching, excluded } = partitionIds(buildings, filter);

map.setSelection('buildings', matching);
map.setSkipped('buildings', excluded);
plot.setSelection(matching);

const records = await db.getLayer('buildings', { filter });
const input = filterCollection(buildings, filter);
```

- **Map.** `setSkipped` replaces the mask. If other rules also hide features, combine exclusions in the application before updating the layer.
- **Plot.** Highlighting preserves context. Use `plot.updateCollection(input)` to recompute the chart over matching rows. Keep the original collection to restore it on clear. Preserve the [existing Plot filter semantics](../archive/analytical-workflows/PREDICATE-CONTRACT.md#existing-behavior-to-preserve).
- **DB.** ID conditions require the same stored identity space. Attribute conditions can apply to a larger population than a plotted sample.
- **Compute.** Pass `input` to the appropriate pipeline input. For visibility analysis, restricting viewpoints may still require the complete scene as occluders.
- **UI.** Use existing generic channels and request guards when useful. The application owns propagation and synchronization.

No new `setFilter()` or `clearFilter()` methods are required on Map or Plot for this workflow.

## 6. Checklist for future API reviews

1. Show an existing application where the current API causes duplicated logic, incorrect behavior, or measurable cost.
2. Try the existing operations and an application-local adapter. Compare complexity, correctness, and performance.
3. Prefer the smallest compatible addition. Avoid aliases for cosmetic consistency and preserve behavior when new options are omitted.
4. Test existing calls, clear and empty states, invalid inputs, and standalone package use. Verify declarations and packed consumers when public exports change.
5. Record the decision and evidence. Handle any future breaking change in a separate compatibility review with a migration plan.
