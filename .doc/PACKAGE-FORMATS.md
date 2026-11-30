# Package formats and runtime ownership

This contract describes current workspace builds and the upcoming 5.0.0 release. Previously published 4.1.1 artifacts are unchanged.

All six packages support ES modules, CommonJS, and classic browser scripts (UMD). Each functional package can be installed independently: map does not require DB, compute, or plot. npm installs its declared shared-core dependency automatically.

## npm and module consumers

```sh
npm install @urban-toolkit/autk-map
```

```js
// ES module
import { AutkMap } from '@urban-toolkit/autk-map';
```

```js
// CommonJS
const { AutkMap } = require('@urban-toolkit/autk-map');
```

The same root-import pattern works for core, DB, compute, plot, and the umbrella. Umbrella subpaths (`@urban-toolkit/autk/core`, `/map`, `/db`, `/compute`, `/plot`) also support both module formats.

If the application imports core directly, declare it as a direct dependency too:

```sh
npm install @urban-toolkit/autk-core @urban-toolkit/autk-map
```

```js
import { registerCrs } from '@urban-toolkit/autk-core';
import { AutkMap } from '@urban-toolkit/autk-map';
registerCrs('APP:LOCAL', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
const map = new AutkMap(canvas, { crs: 'APP:LOCAL', showUi: false });
await map.init();
```

Published module builds externalize runtime dependencies, including core. They never embed a private Autark module. Use one coordinated version of the packages in an application; installing incompatible core versions can still create separate dependency graphs.

Node.js **22.14.0 or newer** is required for module loading. Node ESM and CommonJS entries share one canonical implementation, including when an application mixes `import` and `require()`. This preserves class identity and CRS registries. All CommonJS entries use Node's synchronous ESM loading; third-party ESM dependencies must not introduce top-level await into that path. Browser bundlers select browser ESM entries instead of the Node adapters.

The TypeScript ESM and CommonJS entries reference the same canonical declaration graph. Consumers can mix module formats without creating incompatible private-class type identities. Public GeoJSON declarations have direct `@types/geojson` dependencies.

Module loading in Node does not make map/plot rendering or WebGPU execution available without the required browser/DOM/GPU environment. Build tooling remains pinned separately in the repository.

## Classic browser scripts

Copy the desired packages' `dist/` contents to your server. Load core **once**, before any functional module. No other functional package is required when using map alone:

```html
<canvas id="map" width="800" height="600"></canvas>
<script src="./vendor/autk-core/autk-core.umd.cjs"></script>
<script src="./vendor/autk-map/autk-map.umd.cjs"></script>
<script>
  autkCore.registerCrs('APP:LOCAL', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
  const map = new autkMap.AutkMap(document.getElementById('map'), { crs: 'APP:LOCAL', showUi: false });
  map.init().catch(console.error);
</script>
```

Serve `.cjs` script assets with a JavaScript MIME type. Each package exposes `./umd` for locating its browser-script asset; use the package root, not this asset subpath, for Node imports/requires.

| Package | Script file | Global namespace | Load first |
| --- | --- | --- | --- |
| core | `autk-core.umd.cjs` | `autkCore` | Nothing |
| map | `autk-map.umd.cjs` | `autkMap` | core |
| DB | `autk-db.umd.cjs` | `autkDb` | core |
| compute | `autk-compute.umd.cjs` | `autkCompute` | core |
| plot | `autk-plot.umd.cjs` | `autkPlot` | core |
| umbrella | `autk.umd.cjs` | `autk` | All five source packages |

UMD bundles deliberately include third-party runtime code so users do not need to arrange a separate global for every vendor dependency. They still externalize all Autark dependencies. Their `THIRD_PARTY_NOTICES.txt` files preserve available bundled dependency license/notice texts and must accompany redistributed bundles. This is not a full third-party license or asset-rights audit.

Choose either browser ESM or classic-script Autark entries for a page; do not load both core implementations into the same realm. Node's mixed ESM/CommonJS guarantee does not extend to mixing browser ESM and UMD assets.

DB's browser distribution includes its four DuckDB WASM/worker sidecars. When bundling an application, deploy these beside the emitted DB-containing entry/chunks if using local assets. CSP must allow the worker/blob and WASM execution. The existing loader still uses its CDN fallback on non-local hosts (tracked separately in audit finding R9); this packaging change does not introduce a new asset-resolution API. DuckDB spatial-extension loading also requires access to the extension repository or a separately configured deployment cache.

DuckDB uses its own PROJ engine for SQL transformations: pass supported EPSG names or actual PROJ/WKT definitions to DB CRS parameters. Names registered by core's `registerCrs` are shared by core/map consumers, not automatically installed into DuckDB's separate PROJ registry.

DuckDB is pinned to `1.33.1-dev57.0`, the registry's `latest` at the packaging review. Its prerelease-looking name is intentional, not a floating development-channel dependency. Direct Arrow usage now follows DuckDB's `^17` major instead of installing Arrow 21 alongside it.

### Migration notes

- UMD namespaces are now `autkCore`, `autkMap`, `autkDb`, `autkCompute`, `autkPlot`, and `autk`. Replace the former hyphenated global names; no compatibility aliases are provided.
- Dependent UMD scripts require core to be loaded first. They are no longer self-contained copies of core.
- Node consumers should use package exports, not deep imports of browser UMD files. `require()` now returns a native ESM namespace with read-only exported bindings; do not monkey-patch module exports. The DB root also selects the correct Node/browser adapter through conditional exports.
- If manually splitting browser vendor chunks with Rolldown/Vite, preserve dependency initialization order (`strictExecutionOrder: true`). Proj4 initializes projection definitions during module evaluation.

## Verification

```sh
make verify
npm run pack:packages
npm run test:packages
npm run test:packages -- --pnpm
npm run test:packages -- --browser
```

The default consumer check installs all six artifacts together, verifies mixed ESM/CommonJS runtime identity and real Node DB initialization/ingestion, builds a browser app, then installs each package alone using nested npm dependencies. ESM and CommonJS types are checked without `skipLibCheck`.

`--pnpm` requires pnpm on PATH and uses its non-hoisted isolated layout. `--browser` requires a WebGPU-enabled Chrome (`CHROME_BIN` can override its path), tests each source package's UMD script independently with core, then all UMD packages together and a bundled browser ESM app. It checks named/PROJ/WKT CRS registration, actual map initialization/ingestion, plot rendering, compute dispatch, DB workers/WASM/ingestion, and umbrella identities. No source aliases are used.

`AUTK_TEST_NODE=/path/to/node` selects an alternate consumer runtime while retaining the repository's build/test tooling runtime. CI checks the minimum Node version separately from the pinned build-tool version.
