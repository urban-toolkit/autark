# Autark public API report

**Snapshot** · [cc8304f7](https://github.com/urban-toolkit/autark/commit/cc8304f7) · `feat/analytical-integration` · December 18, 2026

This report covers the local build after the analytical workflow changes. All seven manifests say `5.0.0`. The commit identifies the exact API reviewed here. A previously published npm package with the same version may differ.

**Workspace changes since this snapshot.** Core now exports the `StyleChange` type. Map and Plot each have a `STYLE_CHANGE` event and `AutkPlot` has a silent `updateStyle(changes)` method. See [the linking example](../../autk-plot/REFERENCE.md#linking-an-axis-color-to-another-view). The inventories and counts below remain tied to the commit above.

## At a glance

The six standalone package roots expose **191 JavaScript names and 307 additional TypeScript-only names**. Map has the largest main class, with 51 methods on `AutkMap`. Plot exposes 112 type-only names, yet its main class has just eight methods. Core has the most runtime exports, spanning application helpers, geometry algorithms and shader source.

Follow a package link for its class members, function signatures, enums, constants and type index. Each index links to the defining source files.

| Entry point under `@urban-toolkit/` | Classes | Functions | Enums and constants | Runtime names | Type-only names | Class methods |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [autk-core](public-api/core.md) | 13 | 57 | 14 | 84 | 54 | 89 |
| [autk-db](public-api/db.md) | 1 | 8 | 11 | 20 | 56 | 24 |
| [autk-map](public-api/map.md) | 9 | 1 | 8 | 18 | 60 | 137 |
| [autk-plot](public-api/plot.md) | 5 | 34 | 1 | 40 | 112 | 30 |
| [autk-compute](public-api/compute.md) | 4 | 3 | 0 | 7 | 10 | 4 |
| [autk-ui](public-api/ui.md) | 2 | 20 | 0 | 22 | 15 | 4 |
| **Standalone roots** | **34** | **123** | **34** | **191** | **307** | **288** |
| [autk-ui/dom](public-api/ui-dom.md) | 0 | 26 | 0 | 26 | 23 | 0 |
| [autk-db/vite](../../autk-db/vite.d.mts) | 0 | 1 | 0 | 1 | 0 | 0 |
| [autk](#umbrella-package) | 0 | 0 | 0 | 6 namespaces | 0 | 0 |

**How to read the numbers.** A class counts once at runtime. Its methods appear in the final column, outside the export totals. For example, Map's 137 methods include renderer and layer classes. An application typically starts with `AutkMap` alone. The totals count names per entry point, so a re-export like `DEFAULT_LINE_WIDTH` counts in both Core and Map. Subpaths and the umbrella are excluded from the standalone totals.

## Core

[Full inventory](public-api/core.md) · [Usage reference](../../autk-core/REFERENCE.md)

Core defines the common language between modules. An application can use it directly on a GeoJSON collection without opening a database or creating a view.

| Task | Public API | Important behavior |
| --- | --- | --- |
| Identify features | `ensureAutkIds`, `allocateFeatureId`, `reserveAutkIds`, `FeatureIndex` | `autkId` lives on the feature. `AutkId` is its TypeScript type. Use `idsAt` and `positionsOf` to translate positions within a snapshot. |
| Evaluate a condition | `Filter`, `ParsedFilter`, `parseFilter`, `evaluateFilter` | Parsing validates fields, operators and null policy. With SQL semantics, retain rows whose result is exactly `true`. |
| Edit properties | `PropertyEdit`, `applyCollectionChanges`, `ChangeSummary` | Set or unset a path on identified features. The result contains a collection and a summary. Geometry and membership changes require a separate workflow. |
| Classify and prepare geometry | `inferGeometryFamily`, `inferCollectionLayerType`, `resolveRenderLayerType`, `Triangulator*` | Geometry, layer semantics and rendering capabilities are separate decisions. |
| Project and style data | `registerCrs`, `createCoordinateTransform`, `reprojectFeatureCollection`, `ColorMap`, `buildTransferContext` | Use the same coordinate and color conventions for related views. |
| Work with views and events | `Camera`, `CameraMotion`, `EventEmitter`, `NamedSelection` | Applications decide which events to propagate and when. |

Persist stable domain keys in saved links and resolve them to the current session's IDs when reopening. Independent imports of the same data can assign different session IDs.

## DB

[Full inventory](public-api/db.md) · [Usage reference](../../autk-db/REFERENCE.md)

`AutkDb` manages DuckDB workspaces. Its 24 methods cover the following operations.

| Task | Methods |
| --- | --- |
| Lifecycle and workspace | `init`, `destroy`, `setWorkspace`, `getWorkspaces`, `getCurrentWorkspace`, `getWorkspaceConfiguration` |
| Ingestion | `loadOsm`, `loadCsv`, `loadJson`, `loadGeojson`, `loadGeoTiff` |
| Data and metadata | `getTable`, `getLayer`, `getRaster`, `getBoundingBoxFromLayer`, `getTablesMetadata`, `getLayersMetadata`, `getRastersMetadata` |
| Analysis | `rawQuery`, `spatialQuery`, `buildHeatmap` |
| Mutation | `patchProperties`, `updateTable`, `removeLayer` |

`getLayer(name, { filter })` applies a Core predicate to stored vector features. Omitting the filter returns the full layer. An active empty ID filter returns zero features. `osmElements` controls output expansion after filtering. For a grouped building, use the stored parent's ID when querying its elements. Raster layers reject feature filters.

For custom SQL, `filterSql` compiles a parsed condition against an explicit column mapping. The package also exports `regionPredicate` and `selectionSql`. For property writes, `patchProperties({ tableName, changes })` reports matched and changed counts. The application chooses how to refresh views after a write.

**Additional entry points.** [`autk-db/vite`](../../autk-db/vite.d.mts) exports `autarkDbAssets()`. [`autk-db/vite/client`](../../autk-db/vite-client.d.ts) declares the `virtual:autark-db-assets` module and its `duckdbBundles` value for TypeScript. The client declaration has no runtime entry point.

## Map

[Full inventory](public-api/map.md) · [Usage reference](../../autk-map/REFERENCE.md)

Create `new AutkMap(canvas, options)`, await `init()`, load layers and call `destroy()` during teardown. Map addresses data by layer ID. These are the main method families.

| Task | Representative members |
| --- | --- |
| Load and arrange layers | `loadCollection`, `loadMesh`, `loadTiles`, `removeLayer`, `getLayerOrder`, `setLayerOrder` |
| Update a view | `updateThematic`, `updateRaster`, `updateColorMap`, `updateRenderInfo`, `setTooltip` |
| Interact with features | `getFeatureIndex`, `setSelection`, `setHover`, `setSkipped`, `events` |
| Interact with rendered components | `setComponentSelection`, `setSkippedComponents` |
| Draw and manage regions | `setSelectionTool`, `createNamedSelection`, `setActiveNamedSelection`, `undoNamedSelection`, `RegionDrawer` |
| Navigate and configure | `setView`, `fitBounds`, `resetCamera`, `screenToLonLat`, `lonLatToScreen`, `updateUi` |
| Terrain and rendering | `loadTerrain`, `removeTerrain`, `getTerrainValidationStats`, `draw`, `requestRender`, `resize` |

`MapEvent` covers click, hover, named selection, camera and layer visibility. For cross-view interactions use feature IDs. A rendered component can represent only part of a feature. Keep those component indices local to Map.

## Plot

[Full inventory](public-api/plot.md) · [Usage reference](../../autk-plot/REFERENCE.md)

Create `new AutkPlot(div, config)` for one chart. Its eight methods are `draw`, `updateCollection`, `getFeatureIndex`, `setSelection`, `setHover`, `setBrushExtent`, `setAnnotations` and `destroy`. Read `selection`, `provenance`, `events`, `type` and `instance` through getters.

- `PlotEvent` covers click, hover and brushes in one or two dimensions. A brush extent describes chart coordinates. Its selected IDs identify the underlying features.
- `ProvenanceModel` and helpers such as `binnedProvenance` and `flowProvenance` relate marks to source features. `setSelection(ids, shares)` accepts optional contributions for grouped marks.
- Extension authors can use `registerPlot`, `registerTransform`, `checkPlot`, `checkTransform` and the provenance checks. These extension points account for part of the difference between the small chart controller and the broader package.

## Compute

[Current guide](05-COMPUTE.md) · [Examples](../archive/compute/EXAMPLES.md) · [Historical inventory](public-api/compute.md)

At this snapshot, `AutkComputeEngine` exposed the two operations below. The [current engine API](../archive/compute/REFERENCE.md#api-summary) also covers registered algorithms, fitted pipelines, structured fields, raycasting, prepared scenes, workspaces and ordered masks.

| Method | Inputs | Result |
| --- | --- | --- |
| `gpgpuPipeline` | Collection, field mapping, WGSL body, output field or columns, optional uniforms | A collection with outputs in `properties.compute` |
| `renderPipeline` | Scene layers, viewpoints, aggregation, optional camera and sampling settings | A collection of viewpoint results aggregated by class or object |

`ComputeGpgpu.run` and `ComputeRender.run` expose the individual pipelines. `GpuPipeline` is their abstract base. The three standalone functions are `generateViewOrigins`, `expandCameraSamples` and `buildCameraMatrices`.

A visibility analysis can limit the viewpoints while keeping the entire scene as potential occluders. Removing buildings from the scene changes the question being answered. The application chooses these populations independently of Map's display mask.

## UI

[Root inventory](public-api/ui.md) · [DOM inventory](public-api/ui-dom.md) · [Usage reference](../../autk-ui/README.md)

The root works independently of Map, DB, Plot and Compute. Its state and coordination helpers can also connect ordinary JavaScript views.

| Task | Public API |
| --- | --- |
| Define typed state | `choices` with codecs such as `integer`, `choice`, `flag`, `interval` or `custom` |
| Read or change state | `Choices.value`, `set`, `update`, `read`, `restore` |
| Share a URL | `bindUrl`, `cameraParam`, `ringParam`, `ringsParam`, `polygonsParam` |
| Connect views | `linked({ initial })` returns `value`, `connect` and `publish`. A named source skips its own delivery. |
| Guard asynchronous work | `Latest.start()` returns a current-request check with an abort signal. `Opening` coordinates asynchronous open and close operations. |
| Build optional controls | Import controls such as `button`, `rangeSlider`, `tabs`, `panel` and `gridLayout` from `@urban-toolkit/autk-ui/dom`. |

The style subpaths are `@urban-toolkit/autk-ui/tokens.css` for design tokens and `@urban-toolkit/autk-ui/styles.css` for tokens plus component styles. Use Map's built-in controls for supported map interactions. UI handles application controls and workspace composition.

## Umbrella package

[Root exports](../../autk/src/index.ts) · [Package manifest](../../autk/package.json)

The root of `@urban-toolkit/autk` exports six namespaces. Its subpaths re-export the corresponding standalone package roots.

| Namespace | Subpath | Example member |
| --- | --- | --- |
| `core` | `@urban-toolkit/autk/core` | `core.parseFilter` |
| `db` | `@urban-toolkit/autk/db` | `db.AutkDb` |
| `map` | `@urban-toolkit/autk/map` | `map.AutkMap` |
| `plot` | `@urban-toolkit/autk/plot` | `plot.AutkPlot` |
| `compute` | `@urban-toolkit/autk/compute` | `compute.AutkComputeEngine` |
| `ui` | `@urban-toolkit/autk/ui` | `ui.linked` |

For example, use `import { map } from '@urban-toolkit/autk'` followed by `new map.AutkMap(canvas)`, or import `AutkMap` directly from `@urban-toolkit/autk/map`. The UI DOM controls and DB Vite plugin use their standalone package paths. All seven manifests also expose a `/umd` browser bundle.

## One filter across modules

Suppose the application has an initialized DB, a Map layer called `buildings` and a Plot built from the same stored features. Heights are numeric meters. The following function analyzes buildings taller than 30 meters and highlights the corresponding features in both views. UI supplies a guard for rapid changes. The application owns the sequence.

```typescript
import { FeatureIndex, parseFilter } from '@urban-toolkit/autk-core';
import type { AutkDb } from '@urban-toolkit/autk-db';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { AutkPlot } from '@urban-toolkit/autk-plot';
import type { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { Latest } from '@urban-toolkit/autk-ui';

function heightAnalysis(db: AutkDb, map: AutkMap, plot: AutkPlot, compute: AutkComputeEngine) {
    const latest = new Latest();

    return async function run(minHeight = 30) {
        const current = latest.start();
        const filter = parseFilter(
            { op: '>', field: 'height', value: minHeight },
            { height: 'number' },
            { nulls: 'sql' },
        );
        const matches = await db.getLayer('buildings', { filter });
        if (!current()) return;

        const index = new FeatureIndex(matches);
        const ids = index.idsAt(matches.features.map((_, i) => i));
        map.setSelection('buildings', ids);
        map.requestRender();
        plot.setSelection(ids);
        if (!ids.length) return matches;

        const result = await compute.gpgpuPipeline({
            collection: matches,
            variableMapping: { height: 'properties.height' },
            wgslBody: 'return height * 3.28084;',
            resultField: 'heightFeet',
        });
        if (current()) return result;
    };
}
```

DB evaluates the predicate once. Map and Plot highlight the resulting IDs. Compute converts heights only for the returned features. The result stays in memory until the application explicitly writes it. An empty query clears highlights and skips GPU work. The guard discards obsolete results while allowing already submitted work to finish.

| If the application wants to… | Use |
| --- | --- |
| Evaluate the same filter without DB | `evaluateFilter(filter, { read: key => feature.properties?.[key] }) === true`. Include `autkId` for ID predicates. |
| Hide nonmatching map features | Pass the complement of the matches within the layer to `map.setSkipped(layer, excludedIds)`. Clear the mask with `[]`. |
| Show a chart of the matching population | `plot.updateCollection(matches)`. Highlighting leaves the chart population intact. |
| Analyze the full population after brushing a sample | Translate the brush into a field condition. A list of sampled IDs can only identify sampled rows. |
| Persist a property change | Build `PropertyEdit[]` and call `db.patchProperties` for a supported table. Refresh other views explicitly. |

See the [data flow guide](../archive/analytical-workflows/DATA-FLOW-AND-SYNCHRONIZATION.md) and the [API alignment review](09-API-ALIGNMET.md) for selection and update behavior.

## Findings for future API reviews

1. **Map deserves the first documentation pass.** Its main class exposes camera, data, interaction and render scheduling operations alongside pointer handlers and diagnostics. Group these by audience in the guide while preserving existing names.
2. **Keep the distinction between selection and filtering visible.** Map and Plot already agree on `setSelection` and `setHover`. Map additionally takes a layer. DB selects records and Compute takes an input collection. A common `setFilter` method would leave the intended population ambiguous.
3. **Document type names that readers cannot import.** Core's `evaluateFilter` signature uses local names `Row` and `Truth`. The row supplies `read(field)` and an optional `autkId`. The return type is `boolean | null`. Consumers can also derive these types with `Parameters<typeof evaluateFilter>[1]` and `ReturnType<typeof evaluateFilter>`.
4. **Keep helpers optional.** UI's `linked` accepts arbitrary values. Applications can connect non-Autark views, translate domain keys and choose whether changes reach the database.

## Counting and verification

- Read each workspace manifest's `exports` map. Resolve the built root declarations and UI DOM declarations with the TypeScript compiler, following re-exports. Count interfaces and type aliases as type-only. Classes and enums appear once under runtime exports.
- Compare the runtime names with the ESM and CommonJS package roots, UI DOM builds and the DB browser ESM entry. Check the umbrella namespaces and subpaths against their standalone roots. The Vite plugin has a separate ESM entry. Stylesheets, ambient declarations and UMD artifacts do not add to the root counts.
- Count public instance and static method declarations on each exported class. Exclude constructors, getters, setters, fields, inherited members, private and protected declarations from the method column. The inventories still show public constructors, accessors, fields and base classes. Functions returned by factories such as `linked` are shown in their return signatures.
- The inventories summarize declarations and omit imports and comments. Only names listed as exports are directly importable from the indicated entry point. Signature references may use internal or third-party types. Source links target the defining files in this checkout.

This is an inventory of the branch's public surface. It does not introduce new methods, aliases or deprecations.
