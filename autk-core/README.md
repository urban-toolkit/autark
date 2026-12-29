<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-core</h1>

  <p><strong>Shared runtime, CRS reprojection, geometry, camera, and color utilities for Autark.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-core`** provides the shared low-level primitives used across all Autark packages, including Proj4js CRS transformations, named spatial selections, color maps, camera math, and polygon triangulation.

[Quick start](#quick-start) · [Filters](#filtering-records) · [Edits](#editing-identified-features) · [API](#api-summary) · [Building parts](#building-parts) · [Projections](#crs-transformations)

## Installation

```bash
npm install @urban-toolkit/autk-core
```

ESM, CommonJS, and browser-script builds are supported.

## Quick start

Keep a selection when a chart omits a feature or changes its order. Identify the collection once before deriving views. Both views reuse those identified features.

```ts
import { ensureAutkIds, getFeatures } from '@urban-toolkit/autk-core'
import type { FeatureCollection } from 'geojson'

const lots: FeatureCollection<null> = {
  type: 'FeatureCollection',
  features: ['A', 'B', 'C'].map(key => ({
    type: 'Feature', geometry: null, properties: { key },
  })),
}

const source = ensureAutkIds(lots)
const selected = source.features.filter(f => f.properties?.key !== 'A').map(f => f.autkId)
const chart = { ...source, features: source.features.filter(f => f.properties?.key !== 'B').reverse() }
console.log(getFeatures(chart, selected).map(f => f.properties?.key)) // ['C']
```

A selection of B and C resolves to C in the chart. The map and chart can forward their selections unchanged. Both assign missing IDs in place on load. If you copy the data first, call `ensureAutkIds` before making copies so they inherit the same IDs. Loading a file twice independently requires matching by a stable source key.

| Operation | Result |
| --- | --- |
| `isAutkId(value)` | Checks that a value is a nonnegative safe integer, including zero. Use `indexFeatures(collection).has(id)` to check membership. |
| `ensureAutkIds(collection)` | The same collection with typed top-level `autkId` values. Existing IDs survive. |
| `getFeature(collection, id)` | The matching feature or `undefined`. ID zero is valid. |
| `getFeatures(collection, ids)` | Matching features in request order, preserving duplicates and omitting missing IDs. |
| `getFeatureIds(collection)` | An ID snapshot that retains no feature objects. |
| `indexFeatures(collection)` | A read-only map from ID to source feature for repeated lookups. |

In TypeScript, `IdentifiedCollection<C>` guarantees a validated `AutkId` on every feature of collection `C`. Use the value returned by `ensureAutkIds` when starting with plain GeoJSON. Both `applyCollectionChanges` and reprojection of identified data preserve the typed IDs. Reprojection alone never creates IDs.

The helpers validate the collection in linear time. For repeated lookups, build one index and use `byId.get(id)`. Rebuild it when membership, IDs or feature references change. Save a stable domain key, such as a parcel number, to restore a feature in a future session.

## Filtering records

Use `parseFilter` once per expression, then `evaluateFilter` for each candidate row. The caller chooses the records and maps logical names to values. Only `true` selects a record.

```ts
import { parseFilter, evaluateFilter } from '@urban-toolkit/autk-core';

const filter = parseFilter({
    op: 'and',
    terms: [
        { op: 'range', field: 'area', min: 2000, max: 5000 },
        { op: 'not', term: { op: 'in', field: 'use', values: ['09'] } },
    ],
}, { area: 'number', use: 'string' }, { nulls: 'sql' });

const rows: Record<string, unknown>[] = [
    { area: 2500, use: '01' },
    { area: 3000, use: null },
];
const matches = rows.filter(row =>
    evaluateFilter(filter, { read: field => row[field] }) === true
);
```

- `sql` preserves unknown (`null`) through negation. The example selects only the first row. With `false-at-leaf` the missing membership test becomes false before negation and both rows qualify.
- Use `==` and `!=` for typed scalar equality, `<`, `<=`, `>` and `>=` for numbers, and `in` or `not-in` for nonempty lists of strings or numbers. Use `is-null` and `is-not-null` for missing data. Numeric ranges require at least one bound and default to closed endpoints. Set `lower` or `upper` to `'open'` to exclude that endpoint.
- Combine leaves with `and` or `or` over `terms`, or `not` over one `term`. A negative leaf such as `not-in` gives false for missing data under `false-at-leaf`. Explicitly negating `in` gives true in that case.
- An `ids` leaf matches session feature IDs. Pass the current `autkId` alongside `read`, including for an empty ID list, which matches nothing. Use IDs from the same population. Keep session IDs out of durable links.
- Supply an own field schema and an explicit policy. Wrong scalar types and nonfinite numbers throw. Parsed filters are immutable. For portable attribute filters, serialize `filter.expression` and parse it again with trusted field types and policy. Limits are 64 levels, 4,096 nodes, and 1,000,000 total literal values.

## Editing identified features

Use `applyCollectionChanges` to preview a batch of property edits in memory. The application chooses whether to persist the result. The source must already have unique session IDs. Assign them once at ingestion if needed.

```ts
import { applyCollectionChanges, type PropertyEdit } from '@urban-toolkit/autk-core';

// Use the lots collection from the quick start.
const id = source.features.find(f => f.properties?.key === 'A')?.autkId;
if (id === undefined) throw new Error('No lot to edit');

const changes: PropertyEdit[] = [
    { op: 'set', id, path: ['compute', 'score'], value: 0.8 },
    { op: 'unset', id, path: ['draft'] },
];
const { collection: preview, summary } = applyCollectionChanges(lots, changes);
console.log(summary.affectedIds, summary.changedProperties);
```

- Each path is a list of literal keys under `feature.properties`. `['compute.score']` addresses one key and `['compute', 'score']` addresses two levels. Setting `null` keeps a key. Unsetting removes it.
- Sets can create missing object parents, including a null GeoJSON properties container. Existing nulls, scalars, and arrays are leaves. Replace an array as one value.
- Invalid targets, nonfinite or non-JSON values, and overlapping paths on the same feature reject the batch. No write modifies the input. No-op batches return the original collection.
- Treat the base and result as immutable snapshots. Unchanged features, geometry, and untouched property branches are shared. The summary describes structural changes. Even with `geometryChanged: false`, changing a height property may require rebuilding a mesh.

## API summary

`@urban-toolkit/autk-core` groups its exports around a few responsibilities:

- **Property edits** — [`applyCollectionChanges`, `PropertyEdit`, `ChangeSummary`](#editing-identified-features)
- **Color mapping**: `ColorMap`, `ColorMapDomainStrategy`, `ColorMapInterpolator`, `ColorMapConfig`, `ResolvedDomain`
- **Transfer functions**: `DEFAULT_TRANSFER_FUNCTION`, `buildTransferContext`, `computeAlphaByte`
- **Camera utilities**: `Camera`, `CameraMotion`, `CameraData`, `CameraProjection`, `CameraState`, `ViewProjectionParams`
- **Events**: `EventEmitter`, `EventListener`, `SelectionData`
- **Named selections**: `NamedSelection`, `SelectionEvent`, `Place`, `Flow`, `LonLat`, `Ring`, `placeKey`, `samePlace`, `ringKey`, `pointInRing`, `pointInGeometry`
- **Mesh types**: `LayerGeometry`, `LayerComponent`, `LayerBorder`, `LayerBorderComponent`
- **Layer and buffer types**: `LayerType`, `BoundingBox`, `TypedArray`, `TypedArrayConstructor`
- **Utilities**: `valueAtPath`, `isNumericLike`, `computeOrigin`, `computeGeometryCentroid`, `computeBoundingBox`, `isLayerType`, `mapGeometryTypeToLayerType`, `offsetPolyline`
- **Building features**: `normalizeBuildingFeature`, `BuildingPartProperties`
- **Geometry builders**: `PolylineBuilder`, `PolylineData` (width-independent centerlines for shader expansion)
- **Triangulators**: `TriangulatorPoints`, `TriangulatorPolylines`, `TriangulatorPolygons`, `TriangulatorBuildings`, `TriangulatorBuildingWithWindows`, `TriangulatorRaster`

The complete export list lives in [`src/index.ts`](./src/index.ts).

## Attribute paths

`valueAtPath(item, path)` traverses ordinary dot-delimited paths and resolves literal dotted leaf keys such as `sjoin.avg["shadows.jun"]` using the binding `sjoin.avg.shadows.jun`. Fully traversable nested paths take precedence when both forms exist. This shared accessor keeps database join output readable by map, plot and compute without reshaping the source data. Unknown paths still return `undefined`; zero, false and null are preserved.

## Building parts

`normalizeBuildingFeature(feature)` wraps original geometry in a GeometryCollection and validates `properties.parts[].geometryIndex`; it does not union, repair or clone coordinates. Every part must include its `geometryIndex`.

`resolveBuildingParts(feature)` resolves the wall top and base independently. A part inherits each group of tags unless it supplies a value in that group. Core skips `null`, `undefined`, empty strings and whitespace when choosing a tag. For example, `{ height: null, 'building:levels': 9, min_height: '' }` gives a wall from 0 to 30.6 m. An explicit zero counts as a value. A nonnumeric height such as `'unknown'` remains invalid.

`TriangulatorBuildings` preserves building identity across its original parts. Raised parts have downward-facing floors in both `buildMesh` and `buildPackedMesh`. Window triangulation uses original roofs/rings and component-aware window IDs, not a convex hull.

Tests from the repository root: `npm test -- autk-core/test` (CPU only).

## Named selections

A `NamedSelection` is a set of places with a name and a color, built by picking and drawing and read by the
map, the plots and the database. A place is a feature of a map layer (`{ kind: 'feature', layer, id }`) or a
drawn region (`{ kind: 'region', ring }`, a closed ring of `[longitude, latitude]`). A flow pairs two places:
items that start in one and end in the other.

```ts
import { NamedSelection, SelectionEvent } from '@urban-toolkit/autk-core';

const downtown = new NamedSelection('Downtown', '#1f77b4');
downtown.events.on(SelectionEvent.CHANGE, selection => console.log(selection.places.length));
downtown.addPlace({ kind: 'feature', layer: 'neighborhoods', id: 7 });
downtown.addPlace({ kind: 'region', ring: [[-74, 40.7], [-73.9, 40.7], [-73.9, 40.8], [-74, 40.7]] });
downtown.addFlow({ from: { kind: 'feature', layer: 'neighborhoods', id: 7 }, to: { kind: 'feature', layer: 'neighborhoods', id: 12 }, a: [-74, 40.75], b: [-73.95, 40.78] });
downtown.undo();          // takes back the flow
downtown.color = '#d62728';   // emits change
```

`change` fires after every edit, `undo`, `clear`, and new name or color. `places` and `flows` are read-only
views; edit through the methods so listeners hear about it. Places and flows are compared by value
(`samePlace`): the same layer and id, or a ring with the same vertices to 1e-6 degrees. Adding a place or
flow that is already there does nothing and returns `false`; `removePlace` and `removeFlow` use the same match.

`pointInRing` and `pointInGeometry` count a point on a region's boundary as inside (matching OGC `ST_Covers` boundary semantics), including `Polygon`, `MultiPolygon`, and `GeometryCollection`.

The selection is independent of any map or database. `autk-db` turns one into a SQL condition on a table
(`selectionSql`), and `autk-map`'s `RegionDrawer` reports drawn regions and arrows to add to one. It is not
`SelectionData`, the selection payload shared by map and plot. Public vector interactions use the session IDs stored in `feature.autkId`. Pass selections directly between views of the same identified source.

`ensureAutkIds(collection)` assigns missing IDs in place. For partial DB updates, `validateSuppliedAutkIds(collection)` checks only supplied IDs without allocating any. `TriangulatorBuildingWithWindows.buildWindowLayout` enriches parent buildings and assigns a fresh ID to each window. Each layout entry and window's properties include the parent ID as `sourceAutkId`.

## Data conventions

- Geometry helpers assume planar coordinates unless a function states otherwise.
- `TriangulatorPoints.buildInstances()` produces positions and feature metadata only. Point radius belongs to `autk-map` render state (`updateRenderInfo(id, { renderInfo: { pointSize } })`); the global point-size setter/getter have been removed.
- `PolylineBuilder.build()` produces centerline topology and adjacency, independent of visual width, supporting nested line-bearing geometry collections. `autk-map` resolves line widths in render state and expands centerlines in its shaders. The legacy `TriangulatorPolylines.buildMesh()` API remains available for consumers that explicitly need buffered triangle meshes; the map no longer uses it.
- Triangulators convert GeoJSON and related feature data into render-ready mesh buffers.
- `@urban-toolkit/autk-core` is a stable shared dependency of the other Autark packages, but it exposes lower-level APIs than the higher-level modules.

## CRS transformations

Register a custom projection before transforming coordinates. Longitude comes first in geographic input. This example locates a Manhattan point on a local grid in meters.

```ts
import { registerCrs, reprojectPosition } from '@urban-toolkit/autk-core';

registerCrs('STUDY:NYC', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
const [east, north] = reprojectPosition([-73.98, 40.75], 'EPSG:4326', 'STUDY:NYC');
console.log(east, north);
```

`autk-core` owns the shared Proj4js registry and horizontal transformation utilities.
`registerCrs(name, definition)` accepts PROJ or WKT definitions. Transformations can run
between two projected CRSs as well as to or from longitude/latitude:

```ts
import { registerCrs, reprojectPosition, reprojectFeatureCollection } from '@urban-toolkit/autk-core';

registerCrs('MY:UTM23S', '+proj=utm +zone=23 +south +datum=WGS84 +units=m +no_defs');
const position = reprojectPosition([683000, 7460000], 'MY:UTM23S', 'EPSG:3395');
const projected = reprojectFeatureCollection(collection, 'MY:UTM23S', 'EPSG:3857');
```

For batches, `createCoordinateTransform(sourceCrs, targetCrs)` constructs a converter once
and returns a function accepting positions. Geographic coordinates always use
`[longitude, latitude]`; projected coordinates use `[x, y]`. Z and trailing values are
preserved, not converted between vertical datums. Collection conversion preserves IDs and
properties, handles nested geometries, and recomputes declared bounds from transformed
vertices. Inputs are not mutated; identical CRS names return the original collection.
Geometry is not densified and raster bands are not resampled.

The shared DB/map workspace default remains `DEFAULT_WORKSPACE_CRS`
(EPSG:3395). There is no fixed supported-CRS list: both source and target definitions are
resolved by Proj4js, including geographic-to-projected, projected-to-geographic, and
projected-to-projected conversions. `isSupportedCrs()` validates through Proj4js rather than
a whitelist. `lonLatToCrs()` and `crsToLonLat()` also accept registered/custom definitions.
Unknown definitions, unsupported transformations, and non-finite coordinates throw. Additional EPSG definitions must be registered explicitly. Datum
transformations requiring external grids need those resources; an EPSG name alone does
not guarantee high-accuracy conversion. Geocentric inputs require a separate 3D workflow.

## Camera projection

`camera.setProjection('orthographic')` draws with parallel rays until `camera.setProjection('perspective')`, and `camera.getProjection()` reports which one the camera draws with. At the point the camera looks at, the orthographic view shows what the perspective view shows there, and zoom, pan, tilt and `resetCamera` keep working. `CameraMotion`'s pitch, yaw and roll keep the orthographic scale. `camera.setOrthographicBounds(left, right, bottom, top)` is a separate view: it looks straight down at a fixed rectangle of ground until `resetCamera` or `setProjection('perspective')`.

For navigable cameras, the far distance can grow with camera height and tilt to
cover the distant ground in the view. `getFar()` reports the distance used for projection; the `far` argument to
`resetCamera()` sets its minimum. Orthographic framing is not capped by that
distance. Fixed orthographic bounds keep their existing depth range. Views
looking nearly parallel to the ground can still clip very distant geometry.

To persist a view, serialize `camera.saveState()` and pass the parsed `CameraState`
to `camera.restoreState(state)`. The snapshot restores the projection, pose,
framing scale, near distance, minimum far distance, and any fixed orthographic bounds together. The
receiving camera keeps its current viewport and uses its aspect ratio. Restore
into the same map origin and coordinate system; those are not camera state.
Use snapshots created by `saveState()`, not hand-built or unvalidated data.

In an orthographic view, `getWorldRayDirection` gives every screen position the view direction, and the ray through a position starts at that position on the plane of the eye, not at `getEye()`. `getGroundPoint` gives where that ray meets the ground.

## Documentation

- [Documentation](https://autarkjs.org/introduction.html)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)

## License and acknowledgements

Autark is licensed under the [MIT License](https://github.com/urban-toolkit/autark/blob/main/LICENSE). Copyright (c) 2026 Autark.
Third-party dependencies, datasets, imagery, and other third-party assets remain subject to their respective licenses and attribution requirements.

Autark is developed by a team of researchers from UFF, FGV, NYU, and UIC.

<p>
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uff.svg" alt="UFF" height="36">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/fgv.svg" alt="FGV" height="22">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/nyu.svg" alt="NYU" height="38">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/uic.svg" alt="UIC" height="36">
</p>

Autark is part of [OSCUR](https://oscur.org/), the Open-Source Cyberinfrastructure for Urban Computing project, supported by the National Science Foundation under Awards [#2411221](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411221), [#2411222](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411222), and [#2411223](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411223), with additional support from CNPq and FAPERJ. Any opinions, findings, and conclusions or recommendations expressed in this material are those of the authors and do not necessarily reflect the views of the National Science Foundation or other funding agencies.

<a href="https://oscur.org/"><img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
