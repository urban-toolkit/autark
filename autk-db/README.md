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

## Installation

```bash
npm install @urban-toolkit/autk-db
```

If you use Vite and exclude `@urban-toolkit/autk-db` from `optimizeDeps` (to preserve DuckDB-Wasm worker/WASM URLs), add `'@urban-toolkit/autk-db > @turf/turf'` to `optimizeDeps.include`:

```ts
optimizeDeps: {
  exclude: ['@urban-toolkit/autk-db'],
  include: ['@urban-toolkit/autk-db > @turf/turf'],
}
```

## Usage

Load OpenStreetMap buildings and a thematic CSV of sensor points, run a spatial join, and export the enriched GeoJSON layer:

```ts
import { AutkDb } from '@urban-toolkit/autk-db';

const db = new AutkDb();
await db.init();

// Load OSM buildings for a WGS84 bounding box
await db.loadOsm({
  queryArea: { bbox: [-74.019, 40.700, -74.003, 40.714] },
  autoLoadLayers: { layers: ['buildings'] },
});

// Load a CSV table with Latitude/Longitude columns
await db.loadCsv({
  outputTableName: 'noise_reports',
  csvFileUrl: '/data/noise.csv',
  geometryColumns: true,
});

// Join nearby reports to each building and export as GeoJSON
await db.spatialQuery({
  tableRootName: 'table_osm_buildings',
  tableJoinName: 'noise_reports',
  near: { distance: 100 },
  groupBy: [{ column: 'decibels', aggregateFn: 'avg' }],
});

const buildings = await db.getLayer('table_osm_buildings');
console.log(buildings.features.length);
```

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

Use the session ID from the current stored vector layer. A path starts under `feature.properties`.

```ts
const { matched, changed } = await db.patchProperties({
  tableName: 'lots',
  changes: [{ op: 'set', id: lotId, path: ['compute', 'score'], value: 0.8 }],
})
```

The transaction updates current properties and preserves geometry. See [the reference](REFERENCE.md#property-edits) for supported layers and identity requirements.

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

## Documentation

- [User Guide (`autk-db`)](https://autarkjs.org/autk-db/)
- [Technical Reference](https://github.com/urban-toolkit/autark/blob/main/autk-db/REFERENCE.md)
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
