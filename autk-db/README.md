<div align="center">
  <img src="https://raw.githubusercontent.com/urban-toolkit/autark/main/.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>@urban-toolkit/autk-db</h1>

  <p><strong>In-browser spatial database for urban datasets.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

**`@urban-toolkit/autk-db`** is an in-browser spatial database built on DuckDB-Wasm and its spatial extension. Load OpenStreetMap, GeoJSON, GeoTIFF, CSV, and JSON datasets, run spatial joins and SQL queries, and export GeoJSON layers ready for `autk-map`, `autk-plot`, or `autk-compute`.

[Quick start](#quick-start) · [Vite deployment](#self-host-duckdb-assets-with-vite) · [Filters](#filter-stored-vector-features) · [Precision](#workspace-crs-and-precision) · [API](#api-summary) · [Edits](#property-edits)

## Installation

```bash
npm install @urban-toolkit/autk-db
```

For a Vite application, use the [asset plugin](#self-host-duckdb-assets-with-vite) to serve DuckDB workers and WebAssembly from the same deployment. For a first query in Node, use the package directly.

## Quick start

Load a point from longitude and latitude into a projected workspace. The precision grid is in workspace units, so `0.01` here means one centimeter. The example uses an in-memory table and needs no input file.

```ts
import { AutkDb } from '@urban-toolkit/autk-db';

const db = new AutkDb();
try {
  await db.init();
  await db.setWorkspace('manhattan', { crs: 'EPSG:32618', precisionGrid: 0.01 });
  await db.loadGeojson({
    outputTableName: 'lots',
    sourceCrs: 'EPSG:4326',
    layerType: 'points',
    geojsonObject: {
      type: 'FeatureCollection',
      features: [{
        type: 'Feature', properties: { area: 3100 },
        geometry: { type: 'Point', coordinates: [-73.98, 40.75] },
      }],
    },
  });
  const lots = await db.getLayer('lots');
  console.log(lots.features.length); // 1
} finally {
  await db.destroy();
}
```

For the next two snippets, place the imports at module scope and the operations inside the same `try` block after `getLayer()`. Install `@urban-toolkit/autk-core` directly when importing its filter helpers.

## Filter stored vector features

Use the same Core filter for an exported collection or a custom DuckDB query. This example assumes a GeoJSON layer named `lots` with a numeric `area` property.

```ts
import { parseFilter } from '@urban-toolkit/autk-core';
import { filterSql } from '@urban-toolkit/autk-db';

const filter = parseFilter(
  { op: 'range', field: 'area', min: 2000, max: 5000 },
  { area: 'number' },
  { nulls: 'sql' },
);
const selected = await db.getLayer('lots', { filter });

const where = filterSql(filter, { area: 'lot_area' });
const totals = await db.rawQuery({
  query: `WITH source AS (
    SELECT CAST(properties->>'area' AS DOUBLE) AS lot_area FROM lots
  ) SELECT COUNT(*) AS matches FROM source WHERE ${where}`,
  output: { type: 'RETURN_OBJECT' },
});
```

`getLayer` evaluates the filter on stored features before optional `osmElements` expansion. A filter on `ids` expects session IDs of stored features. An empty ID list selects nothing. Omit `filter` to read the full layer.

For custom queries, bind logical fields to trusted single column names. Use `filterSql(filter, columns, { idColumn: 'session_id' })` if the projection includes matching session IDs. Keep the schema, projection, and column bindings in application code. Never use SQL text from a serialized filter.

## Save property edits

The `LayerCollection` returned by `getLayer` can contain identified vectors or a compact raster. After the vector check, TypeScript knows each feature has an `autkId`. The same check on arbitrary GeoJSON verifies geometry only.

Use the session ID from the current stored vector layer. A path starts under `feature.properties`.

```ts
import { isVectorFeatureCollection } from '@urban-toolkit/autk-db'

if (!isVectorFeatureCollection(lots)) throw new Error('Expected vector lots')
const lotId = lots.features[0]?.autkId
if (lotId === undefined) throw new Error('Expected an identified lot')
const { matched, changed } = await db.patchProperties({
  tableName: 'lots',
  changes: [{ op: 'set', id: lotId, path: ['compute', 'score'], value: 0.8 }],
})
```

The transaction updates current properties and preserves geometry. See [property edits](#property-edits) for supported layers and identity requirements.

## Self-host DuckDB assets with Vite

Register the optional plugin in your Vite config.

```ts
import { defineConfig } from 'vite';
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite';

export default defineConfig({
  plugins: [autarkDbAssets()],
});
```

Import the generated bundle URLs in the browser entry point and pass them to the existing initializer.

```ts
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';

const db = new AutkDb();
await db.init({ duckdbBundles });
```

For TypeScript, add this reference to your Vite environment declaration file.

```ts
/// <reference types="@urban-toolkit/autk-db/vite/client" />
```

The plugin uses the worker and WASM files shipped with the installed `autk-db` version. Vite serves them in development and emits them as separate assets in production. The generated bundle URLs follow Vite's configured deployment base. Existing configurations using the default lookup, `assetBaseUrl`, custom `duckdbBundles`, or `useCdn` can stay in place. Node.js initialization uses the installed DuckDB runtime as before.

## Reference

### Database lifetime

Call `await db.destroy()` when a view closes, even if `db.init()` is still pending.
Concurrent calls to `init()` share one startup. Canceling it rejects those calls
with `Database was destroyed during initialization.` Handle that rejection where
you start the database.

Shutdown releases the worker without waiting for a reply to a stalled startup
request or connection close. Finish queries whose results you need before shutdown.
An outstanding query may never settle after its worker stops. Repeated calls to
`destroy()` are safe. Call `init()` again to start a fresh in-memory database.

### Workspace CRS and precision

Spatial join aggregate functions must be one of `sum`, `avg`, `count`, `min`, `max`, `weighted`, or `collect`; NEAR distances must be finite and nonnegative. Update `idColumn` values name a column or a `properties.*` key, not an SQL expression. Overpass named-area values are encoded as string literals.

Workspace, table, column, staging, and index names are quoted as identifiers throughout DB operations. Names must be nonempty strings without NUL; reserved words, hyphens, Unicode, spaces, dots, quotes, and semicolons are supported as literal names. Workspace and table components are quoted separately, so a dot in a table name does not select another schema. The temporary ASCII-only workspace/output-table restrictions have been removed. Reader options, CRS definitions, and JSON paths are escaped as SQL literals; bounding-box coordinates must be finite numbers and heatmap dimensions must be positive safe integers.

Every workspace defaults to `{ crs: 'EPSG:3395', precisionGrid: 0.01 }`; the grid is one centimetre because the default CRS is metric. Inspect it with `db.getWorkspaceConfiguration()`.

To use another CRS, configure **both** values atomically when creating or selecting an empty workspace. Autark refuses a CRS/grid change after the workspace has tables, because existing geometries cannot be silently reprojected.

```ts
await db.setWorkspace('geographic', {
  crs: 'EPSG:4326',
  precisionGrid: 1e-7,
});
```

`precisionGrid` is expressed in the workspace CRS units. It must be a finite positive value; do not reuse `0.01` for geographic degrees.

Managed vector imports (OSM, GeoJSON, spatial CSV/JSON), updates and vector tables created by `rawQuery` are normalized with `ST_ReducePrecision` **after** transformation to the workspace CRS. Crop/union results and coastal masks use the same grid. This is a behavior change: coordinates and polygon ring order may change; byte-identical geometry round-trips are no longer promised. Building collections are normalized one top-level part at a time, preserving component order, `geometryIndex` and attributes without dissolving overlapping parts. A grid that collapses an input geometry or an entire indexed building part rejects the operation; choose a finer grid. Small holes/components may disappear within the configured tolerance. Raster grids retain their own resolution.

Spatial crops are transactional and do not retry. GeoJSON loading rolls back the new/replaced table and its metadata if normalization or cropping fails. The #106 Back Bay surface/park round-trip is covered by a local regression fixture in `autk-db/test/vitest/node/integration/workspace-precision.test.ts`.

### OpenStreetMap areas, bounding boxes and surface

Both Overpass and local `.osm.pbf` loading accept named administrative areas or a WGS84 bounding box:

```ts
await db.loadOsm({
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] }, // west, south, east, north
  // pbfFileUrl: '/data/lower_mnt.osm.pbf', // optional: read a local extract instead of Overpass
  autoLoadLayers: { layers: ['buildings', 'roads', 'water'] },
  onProgress(phase, layer) {
    console.log(phase === 'loading-layer' ? `Loading ${layer}` : phase.replaceAll('-', ' '));
  },
});
```

`onProgress` reports when each phase starts. For both sources, `loading-layer` supplies
the built-in layer name as its second argument. The example reports `buildings`, `roads`,
`water` and then `surface`. DB builds the surface as a mask even when it stays hidden.
Repeated names produce one event in first-requested order. An explicit `surface`
keeps its position.

`clipping-layers` fires once before DB clips the other built-in layers to the surface.
A surface-only request skips that phase. Custom tag sets have no separate progress
events. Await `loadOsm()` for completion and per-layer timings.

Live Overpass acquisition retries transient network failures and HTTP 429, 502, 503, and 504 responses, with jittered backoff and at most six retries per request. HTTP 502 capacity errors follow the overload schedule (20, 45, 90, 120, 180, and 240 seconds, ±10% jitter). A persistent outage still fails with the server's error details; malformed queries are not retried. Local PBF loading does not depend on Overpass availability.

Named queries use `queryArea: { geocodeArea: 'Illinois', areas: ['Golf'] }`. Both sources match exact named OSM boundaries (including `boundary=administrative` and `boundary=place`) with at least one member node inside the named region, not just its rectangular extent. Overpass derives each thematic area from the same scoped boundary relation via `map_to_area`. PBF reconstructs the region's polygons, including holes and disconnected components, before selecting the requested boundaries. If the PBF lacks usable region geometry (missing, incomplete or invalid), loading continues with a clear warning and matches only the exact boundary names in `areas`. This fallback may include homonymous areas elsewhere in the extract; use a complete extract or `queryArea.bbox` when that ambiguity matters. Missing requested area names still cause an error. The small gallery `lower_mnt.osm.pbf` uses this warned fallback because its New York boundary is incomplete.

Boxes require four finite WGS84 coordinates within geographic limits, with west < east and south < north; antimeridian crossings are unsupported. Overpass spatial selectors acquire candidates, not an exhaustive geometric intersection query. PBF cannot recover relation members absent from the extract.

**Surface is always constructed**, whether requested or not. Its base geometry is the named administrative region or the bbox rectangle. For named queries, Overpass obtains the complete `geocodeArea` boundary and independently collects all `natural=coastline` ways in its **bbox**, including neighboring land regardless of jurisdiction. Building tiles and thematic selection still use `areas`, not the geocode bbox. PBF uses the same classification pipeline, reading all needed ways/nodes from that file without network supplementation. A PBF must contain a usable geocode boundary and complete coastline coverage of its bbox; containing only the requested areas or the administrative relation is insufficient. If region scoping falls back because the geocode is incomplete, no coastal water is inferred.

Coastline direction (land on the left), connected edges and closed/consistently classified faces define land inside the collection bbox. Surface intersects that land with the query's base geometry. Requested `water` retains explicit OSM water polygons and adds **bbox(areas) minus classified land**, bounded to the classified extent. This context can extend outside the administrative area but never outside its bbox, and protects all mapped land, including neighboring islands. Generated water has a negative internal ID and `properties.generated = 'coastline'`, `water = 'sea'`; it is not an OSM source object and is omitted from `getLayer(..., { osmElements: true })`. Filter this marker out when an analysis must use only administrative OSM features. An entirely inland areas bbox produces no generated coastal water; lakes/rivers still come from explicit OSM features.

Missing, incomplete, ambiguous or invalid coastlines produce a clear `console.warn`, retain the full base surface and **never turn unknown land into sea**. This includes a bbox with no coastline: absence alone cannot distinguish all-land from all-sea. Validation detects broken references/networks, but cannot certify that an entire island was not omitted from a truncated extract; use a coherent, sufficiently complete regional snapshot. Coastline mask coordinates are quantized to 1e-10 degrees for endpoint matching; projected masks, generated water and loaded vectors use the workspace precision grid. Area-layer intersection crops retain only polygons, preventing linear remnants from rendering as filled areas.

Both named-area and bbox imports clip roads/parks/water by this surface, even if `surface` is omitted from `layers`. Roads crossing the query boundary or coastal land mask are cropped, including bridges and other roads over water. OSM building parts remain uncut: only parts fully covered by the bbox and surface are retained; partially contained or external parts are discarded. Grouped buildings retain their contained parts with updated geometry indices and OSM element metadata; a building is removed only when no parts remain. Parts touching the boundary but fully contained are retained. This changes the previous optional-surface behavior and can reduce results for named areas. An omitted surface is retained internally for subsequent workspace constraints but excluded from `getLayersMetadata()` and per-layer load timings; it remains inspectable through `getTablesMetadata()`/`getLayer()`. Include `surface` to expose it normally. Overpass caches use `v5` for named queries and `v4` for bbox queries, rejecting older payloads that mixed coastlines into thematic responses or classified only the areas extent.

BBox and named-area loading is demonstrated by the [PBF gallery example](../gallery/src/autk-map/osm-layers-pbf.html).

### Typed OpenStreetMap tag sets

Overpass and local PBF loading support custom tag-selected layers beside the standard themes. **Each set requires one `type`** and creates only `<outputTableName>_<name>_<type>`; there is no automatic three-layer split or geometry conversion.

```ts
await db.loadOsm({
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: [] }, // Tag-only load; surface is still mandatory and internal.
  tagSets: [{
    name: 'cafes',
    type: 'points',
    tags: [{ key: 'amenity', value: 'cafe' }],
  }],
});
const cafes = await db.getLayer('table_osm_cafes_points', { osmElements: true });
```

Filters within a set use **OR**: `{ key: 'shop' }` matches key presence, while `{ key: 'amenity', value: 'school' }` matches an exact value, never a regex. `points` accepts nodes only; a school mapped only as an area is not converted into a centroid. `polylines` accepts open ways and closed linear ways. `polygons` accepts closed area ways and `type=multipolygon` relations; other relation types are ignored. A closed way is linear when `area=no`, or when `highway`, `barrier`, `railway` or `waterway` is present without `area=yes`; other closed ways default to areas. This is a limited classification policy, not a universal OSM tag classifier.

All tag sets are filtered/cropped against the same mandatory, optionally coastal **surface**: external points are removed, lines/polygons are clipped, and empty or wrong-dimensional intersection components are discarded. Relation members outside the area are downloaded for assembly, but their external geometries do not survive clipping as independent features. Results use the workspace CRS and precision grid, including element export. Invalid or incomplete ways are skipped with a warning; relations use the existing ring assembler and its missing-member warnings/limitations. Database failures and precision-grid collapse errors still propagate.

A set with no features after clipping has no table or timings entry. Reload replaces the set's layer, removes obsolete geometry-family tables for that same set, and restores its old table/metadata if processing fails. Sets omitted from a later call are not deleted. Per-set table replacement and clipping are transactional; the entire OSM import remains non-atomic. Tag timing entries carry `tagSet` and a **final, post-clipping** `featureCount`.

Tag sets work with either source. With `pbfFileUrl`, the streaming reader selects matching nodes, ways, and multipolygon relations locally, retaining untagged members for assembly and tagged way vertices without duplicates. The file must contain the required objects; missing data is never fetched from Overpass. Validation allows at most 8 sets, unique lowercase identifier names (up to 32 characters), and 1–64 filters per set. Keys use `[A-Za-z0-9][A-Za-z0-9_:.-]*` (up to 255 characters); values are 1–255 characters without control characters. For the live source, one extra Overpass request acquires all sets, with selectors restricted to requested element families. Cache keys include geometry types and canonical filters, not set names/order; traditional full-data cache entries never satisfy tag requests.

The gallery demonstrates named-place, bounding-box, and custom-tag queries with a [bundled PBF in La Condamine, Monaco](../gallery/src/autk-map/osm-layers-pbf.html). `loadOsm()` still supports live Overpass through the `queryArea` path; pass `overpassEndpoint` to use a self-hosted or commercial instance, since the public servers are heavily loaded and some reject third-party use.

### Building features and spatial joins

With `layerType: 'buildings'`, each feature is stored/exported as one GeometryCollection of its original parts, normalized independently to the workspace precision grid. Use `properties.parts[].geometryIndex` for per-part attributes. Distinct GeoJSON features remain distinct even when they overlap. OSM `type=building` relations associate original member ways and multipolygons without generating a duplicate geometry, including disconnected/untagged members. A member with a role other than `outline`, `part`, `outer` or empty, such as `roof` or `column`, is a part when the building layer selects it by its own `building` or `building:part` tags; any other such member (a roof `ridge` line, an untagged area) adds nothing and never becomes a building of its own. Orphan ways tagged `building:part` (except `no`) are associated with a relation only when their whole geometry is covered by an original outline of exactly one usable surface relation. Explicit outline roles are authoritative. An empty or outer role also qualifies when the member is tagged as a whole building. If it also carries an active `building:part` tag, it must be the only outline candidate and cover all other building members of the relation, with at least one other member present. An explicit `part` role never defines an outline. Holes are respected, explicit ownership is never overridden, and inferred parts do not become outlines. Ambiguous containment warns and leaves the part unassociated; partial overlap and independent buildings do not qualify. Before intersection clustering, a standalone OSM building can join a parts-only relation when the two names match exactly and the declared parts cover exactly its footprint. Both sides must have a unique match. The importer records this association in `osmRelation.inferredOutline`. Remaining unassociated ways retain intersection-based clustering. General relation attributes are inherited by parts, whose own tags take precedence. `properties.osmRelation` retains the relation ID (string), membership/roles (`type: 'relation'` marks a multipolygon member) and original tags; optional `osmRelation.inferredParts` records inferred IDs and `method: 'outline-containment'` separately from original members. Feature.id normally remains the minimum source part ID (negative internal keys disambiguate rare way/relation ID collisions; use the element export for OSM identity); unusable/missing outline or part geometry or shared ownership causes a console warning and omission of the whole affected relation, avoiding partial buildings. Conflicting roles and relations with no members to draw also warn and skip the affected relation plus all its direct way members; unrelated buildings continue loading. Invalid membership is not converted into a partial building or standalone member features. Explicit `location=underground` parts and relations are excluded from this surface building layer with a console warning, before spatial clustering; above-ground parts of mixed buildings remain. Height zero, negative `layer` and basement-level tags alone do not trigger exclusion. The footprint comparison uses a temporary union. Stored parts retain their original geometry without a convex hull or persistent `agg_geometry`. Both PBF and Overpass collect `type=building` relations, their way members and multipolygons tagged `building` or `building:part` (a multipolygon member without those tags is missing); Overpass uses versioned cache keys so older responses lacking these relations are not reused. Source parity requires the same OSM snapshot and complete relation geometry: a local extract cannot reconstruct coordinates for members absent from the PBF.

Public GeoJSON IDs are separate from internal numeric row IDs:

```ts
await db.updateTable({
  tableName: 'buildings', strategy: 'update',
  idColumn: 'geojson_id', data: updatedBuildings,
});
```

Keep each input Feature.id for this update; missing IDs are rejected. `idColumn: 'id'` deliberately addresses an internal row key instead.

Spatial joins count matched features once, not individual parts. Aggregate paths remain `properties.sjoin.count.points` and similar. A join without aggregation now keeps one root feature with `properties.sjoin.matches: [{ id?, properties }]`; no matches gives an empty array. Nonaggregated named fields become arrays. NEAR still defaults to centroid distance; `near.useCentroid: false` uses minimum component distance.

GeoJSON building import/update rejects invalid geometry without repair. OSM buildings instead log invalid/missing/empty/non-polygonal geometry with `console.warn` and skip the affected feature, continuing the import without repair. Database/transaction errors are not swallowed. OSM bbox and named-area imports discard parts not fully contained in the surface instead of cutting them, preserving grouped buildings with surviving parts; other workspace polygon crop behavior remains. Old per-part OSM tables, custom SQL, flattened join consumers and stored window IDs need migration/reload.

Tests from the repository root: `npm test -- autk-db/test` (real DuckDB-WASM in Node; spatial extension access required, no Playwright).

### Filtering stored features

`getLayer(name, { filter })` accepts the `ParsedFilter` returned by Core’s `parseFilter`. The option applies to vector layers. An omitted filter preserves the existing export. Filtered exports keep the original workspace or layer bounds and the stored session IDs. Raster inputs reject feature filters.

- For JSON-backed features, bind logical fields relative to `properties`. For example, `compute.score` tries the nested property first, followed by a literal dotted key. Paths support up to 64 segments. Missing and explicit null values follow the filter policy. A numeric string remains a string, including an OSM height tag such as `'30'`. Use an explicit projection to convert units or types.
- For column-backed features, use the exact exported attribute names. Geometry and private session-ID columns are excluded. Identity leaves address top-level session IDs through the internal DB mapping.
- `osmElements` controls only the output. Filter by the stored parent’s session ID to export all its elements. Resolve exported element selections to stored parents before reusing them in a query. Missing provenance falls back to the same filtered parents.

`filterSql(filter, columns, { idColumn }?)` produces a parenthesized DuckDB condition for custom queries. Bind each logical field to a trusted column name, with a separate integer session-ID column for identity leaves. DB quotes each name as one identifier, so `'t.height'` is a literal dotted column. Project joins, JSON extraction and derived values under explicit aliases first. The caller owns eligibility, grouping, ordering, and sampling. See the [filter example](#filter-stored-vector-features).

### Exporting individual OSM elements

The default `getLayer(name)` is unchanged: buildings remain consolidated GeometryCollections. For an analytical download with one feature per retained OSM element, request the opt-in mode:

```ts
import type { GetLayerOptions } from '@urban-toolkit/autk-db';

const options: GetLayerOptions = { osmElements: true };
const elements = await db.getLayer('table_osm_buildings', options);
// Feature.id: 'way/201' or 'relation/201' (separate OSM namespaces).
// Properties: own source tags + osm_type, numeric osm_id, and building_id for buildings.
// Geometry: the current Polygon/MultiPolygon component, not an aggregated collection.

const parks = await db.getLayer('table_osm_parks', options);
const roads = await db.getLayer('table_osm_roads', options);
```

Two touching house ways can export as two features with their own heights and a shared `building_id`. Multipolygon relations with their own stored geometry export as `relation/...`. Ownership-only `type=building` relations do not generate duplicate geometry/features; their members retain the association via `building_id`. Treat building IDs as opaque grouping keys, not OSM identities. Results are ordered by building ID (buildings), then OSM type and numeric ID.

The mode preserves source tags separately from common/inherited building attributes and from added analytical properties. Generated `osm_type`/`osm_id` and building association fields take precedence over source tags with those names. Internal layer markers are removed from feature properties; root layer metadata and workspace bbox follow ordinary export.

Geometries are the currently stored, CRS-transformed, precision-normalized and filtered/cropped geometries, not the original raw OSM coordinates. Buildings remain whole components; roads/parks/water retain the existing crop behavior. Invalid or underground building elements omitted by the import are not resurrected.

Overpass and PBF imports retain source identity/tags/component indices in the internal `__autk_osm_elements` JSON column, without a second geometry copy. Surface, rasters, non-OSM tables, legacy tables without provenance and derived building tables missing component/association metadata fall back to ordinary export. Do not infer OSM identity from `refs` or user-supplied `osm_id` tags. User `updateTable` operations conservatively invalidate element provenance for the entire layer; reload OSM to restore this mode. Raw SQL that alters geometries while retaining provenance must not claim that stale provenance describes the derived layer.

### JSON geometry loading

`loadJson` can import plain JSON records or materialize geometry during load using the same geometry options supported by `loadCsv`:

- `geometryColumns: true` → reads default `Latitude` / `Longitude` fields as points
- `{ latColumnName, longColumnName }` → reads explicit coordinate fields as points
- `{ wktColumnName }` → parses WKT geometry and infers the returned layer family

Every loader also accepts `sourceCrs` for the input coordinates or WKT, at the top level of the call. It defaults to `EPSG:4326`; pass the real CRS for projected files, as in the GeoTIFF examples below.

```ts
const parcels = await db.loadJson({
  outputTableName: 'parcels',
  jsonObject: [
    { id: 1, wkt: 'POLYGON((-43.3 -22.9, -43.2 -22.9, -43.2 -22.8, -43.3 -22.8, -43.3 -22.9))' },
  ],
  geometryColumns: { wktColumnName: 'wkt' },
  sourceCrs: 'EPSG:4326',
});

console.log(parcels.type); // 'polygons'
```

### API summary

* `new AutkDb()`: Creates an isolated database controller.
* `init()`: Initializes DuckDB-Wasm and loads the spatial extension.
* [`destroy()`](#database-lifetime) cancels pending initialization, terminates the worker and clears in-memory state.
* `tables`: Lists tables registered in the current workspace.
* `setWorkspace(name, configuration?)`, `getWorkspaces()`, `getCurrentWorkspace()`, `getWorkspaceConfiguration()`: Manage isolated database schemas and their paired CRS/precision-grid configuration.
* `loadOsm(params)`: Loads OpenStreetMap data from Overpass API or PBF-backed workflows.
* `loadCsv(params)`, `loadJson(params)`: Imports tabular or JSON data.
* `loadGeojson(params)`: Imports custom GeoJSON layers.
* `loadGeoTiff(params)`, `getGeoTiffLayer(tableName)`: Imports and exports GeoTIFF-derived raster layers. For color-coded RGB GeoTIFFs, pass `categoricalRgb: { type: 'categorical', domainSpec: { type: ColorMapDomainStrategy.USER, params: [...] }, colors: [...] }` with one distinct hex color per class name. The import uses exact RGB matches and nearest-neighbor downsampling and returns `band_1` with category names in its band metadata. Unmatched colors become NoData with a warning; an import with no matches fails.
* `getLayer(layerTableName, options?)`: Exports a layer table as a GeoJSON `FeatureCollection`; `GetLayerOptions.filter` restricts stored features before optional `osmElements` expansion.
* `getBoundingBoxFromLayer(layerName)`: Computes a layer bounding box.
* `getTableData(params)`: Reads table data for inspection or UI display.
* `patchProperties({ tableName, changes })` applies [property edits](#property-edits) by session ID.
* `updateTable(params)`: Updates a table using the supported update strategies.
* `spatialQuery(params)`: Runs spatial joins and aggregations from a vector root against vector features or compact raster cell centers.
* `rawQuery(params)`: Executes one `SELECT` or `WITH` query against the current workspace. SQL strings, quoted identifiers, comments, and a trailing semicolon are supported; multiple statements and mutation keywords outside quoted text are rejected. `CREATE_TABLE` output names use the same quoted-name contract as loaders. **This is not a security sandbox:** SELECT expressions and table functions can access external resources or have side effects. Never pass SQL from an untrusted user; control DuckDB extensions, filesystem/network access, and database permissions separately.
* `buildHeatmap(params)`: Creates a grid internally and builds aggregated heatmap outputs. Set `smoothingSigma` to apply a Gaussian blur to each output band. Sigma is expressed in grid cells (0–32, default 0), and the blur runs after aggregation and optional normalization. Smoothed values may be fractional, including counts. Use a higher sigma on a finer grid to retain the same smoothing distance.
* `removeLayer(tableName)`: Drops a table from the current workspace.

Omit `groupBy` or pass `[]` to get one band counting nearby rows. Each explicit `groupBy` entry must include `aggregateFn`, such as `groupBy: [{ column: 'temperature', aggregateFn: 'avg' }]`.

`count` with `column: '*'` counts matched rows; `count` with a named column counts only non-null values in that column. A single count in a spatial join keeps the result at `properties.sjoin.count[tableName]`. When counting multiple distinct columns, named counts use `properties.sjoin.count[tableName + '.' + column]`, and `'*'` still uses the table name. Heatmaps read each count into its own band.

Heatmap bands keep positional IDs (`band_1`, `band_2`, and so on) in `groupBy` order. A band with `normalize: true` is scaled independently to 0–1 across the grid and has `_norm` in its label. When bands of the same aggregate would share a label, the label includes the source column where applicable; any remaining duplicates receive a band-ID suffix. Use the returned `bands` metadata when selecting by label.

## Feature identity in DuckDB

Vector imports store the top-level `feature.autkId` in the reserved BIGINT column `__autk_feature_id`. This session ID is separate from SQL `id`, GeoJSON `feature.id`, and user properties. Existing vector tables acquire IDs on first access. Repeated exports, clipping, reprojection, and spatial joins that preserve root rows keep those IDs.

A matched `updateTable` patch may omit `autkId`. A supplied ID must match the stored ID. Replacement treats the input as a new collection, so carry IDs for rows you want to preserve.

Use `deriveLayer` to create a vector table from trusted SQL expressions. The source is available as `src`. Omit `columns` to select the source columns or supply named expressions including `geometry`. DB carries identity and provenance automatically.

```ts
await db.deriveLayer({
    sourceTableName: 'roads',
    outputTableName: 'long_roads',
    identity: 'preserve',
    clauses: 'WHERE ST_Length(src.geometry) > 100 ORDER BY ST_Length(src.geometry) DESC',
});
```

The length threshold uses workspace units. Choose the identity rule according to what one output feature represents.

- `preserve` keeps IDs through filtering, reordering and one-to-one projections. A join that repeats a source fails and rolls back.
- `new` gives each output row a fresh ID. For a split, each segment has its parent's ID in `feature.sourceAutkIds`.
- `group` gives each aggregate a fresh ID. The top-level `sourceAutkIds` contains the distinct contributing source IDs. For example, group projected points by district with the following call.

```ts
await db.deriveLayer({
    sourceTableName: 'sites',
    outputTableName: 'district_centers',
    identity: 'group',
    columns: {
        geometry: 'ST_Point(avg(ST_X(src.geometry)), avg(ST_Y(src.geometry)))',
        district: "src.properties->>'district'",
    },
    clauses: "GROUP BY (src.properties->>'district')",
});
```

Within a session, `loadGeojson` and `updateTable` with `strategy: 'replace'` preserve top-level `sourceAutkIds` when provided. Omit this field for features without recorded contributors. Keep stable domain keys in saved analyses and resolve them against freshly loaded data. Direct `rawQuery` calls do not infer which entities a query creates.

## Querying rows in a named selection

`selectionSql` turns a `NamedSelection` from `autk-core` (map features, drawn regions, and flows between them)
into the condition for the rows of a table it picks. Declare once where a table's rows are: for each named place
of a row, its longitude and latitude columns (for drawn regions) and the columns that already hold the id of a
layer's feature the row is in (for picked features). Then use the condition in your own query:

```ts
import { selectionSql } from '@urban-toolkit/autk-db';
import type { TableLayout } from '@urban-toolkit/autk-db';

const trips: TableLayout = {
    pickup:  { location: ['px', 'py'], links: { zones: 'pu_zone' } },
    dropoff: { location: ['dx', 'dy'], links: { zones: 'do_zone' } },
};
const starting = selectionSql(downtown, trips, { at: ['pickup'] });             // start in a place
const touching = selectionSql(downtown, trips, { at: ['pickup', 'dropoff'] });  // start or end in one
const along = selectionSql(downtown, trips, { flow: ['pickup', 'dropoff'] });    // follow a flow
const hourly = await db.rawQuery({
    query: `SELECT hour, count(*) AS trips FROM trips WHERE ${starting} GROUP BY hour ORDER BY hour`,
    output: { type: 'RETURN_OBJECT' },
});
```

Feature places become `"pu_zone" IN (...)` on their layer's link column (supporting numeric and string IDs);
regions become a bounding-box test followed by `ST_Covers`, so a point on a region's boundary counts as inside,
as with `pointInRing` in `autk-core`. A place can also specify a DuckDB `GEOMETRY` column (`geometry: 'geometry'`)
with optional `crs` (defaulting to `DEFAULT_WORKSPACE_CRS`) to query tables loaded via `loadGeojson()` or `loadOsm()`.
A region's ring must be closed and non-self-intersecting. A selection that picks nothing gives `false`. Pass `region`
to write regions yourself, for example from a table computed once per region; its result is parenthesized. Two
selections combine with ordinary SQL, such as trips from one to another:
`${selectionSql(a, trips, { at: ['pickup'] })} AND ${selectionSql(b, trips, { at: ['dropoff'] })}`.

Rows are points. Each column name in the layout is a single column and is quoted, so a reserved word such as
`do` works and a name cannot add SQL; to use a column of a joined table, select it under a plain name first.

## Spatial joins with compact rasters

Use a raster loaded by `loadGeoTiff()` or produced by `buildHeatmap()` as `tableJoinName`, with a vector `tableRootName`. The root is updated in place, preserving its feature identities and geometry.

Each decoded cell is an implicit point at its center, not a pixel-area polygon. `INTERSECT` includes centers on polygon boundaries; `near` defaults to centroid-to-center distance and `useCentroid: false` measures distance to the entire root geometry. Distances use workspace CRS units. Centers are transformed individually from the source grid and evaluated on the workspace precision grid; the raster arrays retain their resolution.

```ts
await db.spatialQuery({
  tableRootName: 'roads', tableJoinName: 'lst',
  near: { distance: 1000 },
  groupBy: [{ column: 'band_1', aggregateFn: 'avg' }],
});
```

All existing aggregates, simple matches, column collections and numeric normalization use the same output contract as vector joins. Non-finite/NoData band values become SQL NULL: numeric aggregates and `count(band)` ignore them. `count('*')` counts matched cell centers, even when a band has NoData. Compact rasters are not supported as the root of an in-place join.

Only requested bands cross into DuckDB, as one row of packed numeric arrays. Candidate row/column ranges come from the implicit grid index; no per-pixel geometry table or spatial index is persisted. Inverse-bbox pruning supports identical CRSs and axis-monotone WGS84/Mercator transformations within their domains. Other CRS transformations conservatively scan the full grid to avoid excluding valid centers; these can be more expensive. GeoTIFF grids must be axis-aligned; rotated/sheared grids are rejected rather than incorrectly sampled as their bbox. Resampled rasters use the decoded grid's centers and resolution.

Join keys include literal dots: JavaScript reads `properties.sjoin.avg['lst.band_1']`; SQL uses `json_extract(properties, '$.sjoin.avg."lst.band_1"')`. Autark's shared `valueAtPath` also resolves `sjoin.avg.lst.band_1` for map, plot and compute bindings.

## Property edits

`db.patchProperties({ tableName, changes })` accepts Core `PropertyEdit[]`. Each edit supplies an `id`, an `op` of `set` or `unset`, and a nonempty path of literal property keys. Supply a JSON value for `set`. Arrays are atomic. Setting `null` keeps the key. Unsetting removes it.

Read a JSON-backed vector layer with `getLayer` first. Use its current stored `autkId` values in the same workspace and table. IDs from `osmElements` exports, other tables or previous sessions cannot identify these rows reliably. The application must validate the source and serialize related writes. Numeric IDs alone cannot detect a stale snapshot or a change to the same property.

The transaction reads only targeted properties, applies Core edits, then updates changed rows. `matched` counts distinct targets and `changed` counts distinct modified features. Missing or duplicate targets, conflicting paths and failed writes abort the batch. Geometry, session IDs, metadata and OSM provenance remain intact. Values should be representable as JavaScript JSON. Store precision-sensitive identifiers as strings.

Use complete feature updates for changes to geometry or building associations (`parts` and `building_id`). The internal `__autk_layer` marker is reserved. Raster and ordinary relational tables are unsupported. `updateTable` retains its existing behavior.

## Documentation

- [User Guide (`autk-db`)](https://autarkjs.org/autk-db/)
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
