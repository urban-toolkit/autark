# Autark 5.0.0 RC01 — Pre-release audit

**Baseline:** `4161d941f7aa4994b72e8421e60a2cfc444e463f` (`main`, code unchanged at follow-up review `08010e4053913ccd6ca4cb270f7169aad0d35696`).

**Date:** November 29, 2026 (follow-up codebase verification added November 30, 2026).

**Decision:** **No-go for RC publication until the six Must fix findings below (R1–R4, R12–R13) are resolved.**

This is a repository-wide static/API/packaging review with targeted runtime reproductions, not a claim that every algorithm has been formally verified or that every line received a security review. No library code, package versions, release gates, Git tags, or registry state were changed. Only this report is intended as a tracked change.

The product has four functional modules (`db`, `compute`, `map`, `plot`), but a coordinated release comprises **six npm packages**, including `autk-core` and the `autk` umbrella. All six currently declare version `4.1.1`; that does not mean current main is identical to the published 4.1.1 artifacts.

## Executive summary

The existing engineering checks are strong: builds, types, unit/integration tests, plot browser tests, hardware compute checks, artifact validation, and isolated consumer tests all passed in this audit. Security auditing of the installed lockfile reported zero known vulnerabilities.

Nevertheless, green tests currently miss important public-release problems:

1. Built modules duplicate shared core runtime state and all declared dependencies: a custom CRS registered through core is rejected by the built map package, while manifests double-list bundled dependencies and miss direct `@types/geojson` declarations.
2. The release machinery intentionally accepts only stable versions, cannot safely publish an RC under a separate tag, and has `HEAD^` and late release-notes validation hazards.
3. No repository license file or package license metadata was found.
4. SQL identifiers, expressions, and raw-query boundaries across `autk-db` are broadly unquoted or bypassable; an injected workspace name executed additional statements in a disposable database, and even documented hyphenated names fail to parse.
5. `ComputeRender.uploadLayerToGpu()` misclassifies 2D polygons/polylines whose vertex count is a multiple of 3 as 3D geometry, corrupting object-level visibility aggregation.
6. `autk-plot`'s provenance path view renders dataset column names and custom transform metadata through unescaped `.html(...)`, creating a DOM XSS vector.

Other concrete issues involve database resource ownership and global raster-store collisions, raster nullability, plot state mutation and listener leaks, missing public type exports across all five source packages, deployment-specific asset loading, error contracts, Node.js runtime failures (`HttpCache` and worker module mode), and `AutkMap` GPU device-loss poisoning and teardown races.

**Open PRs snapshot:** Five open PRs (`#150`–`#154`, all passing CI and currently unreviewed) were evaluated against the 5.0.0 release bar. `#153` is a clean bug fix ready to merge; `#154` is low risk once its `style.radius: 0` cross-plot contract is confirmed; the three-PR named-selection/drawing series (`#150`, `#151`, `#152`) introduces meaningful API disagreements, CRS/geometry mismatches, and interactive/SQL edge cases that should be settled before shipping in 5.0.0.

**Dead-code result:** no confirmed obsolete source module suitable for immediate deletion was found. Strict unused-symbol checks passed for all five source packages. Removing code merely because a gallery does not call it would be unsafe.

## Verification performed

Environment: Node **26.13.0**, npm **12.2.2**, macOS, Chrome **158.0.8127.37**, Apple/Metal WebGPU adapter. CI pins different exact tool versions (26.11.1/12.2.0); this was not a fresh CI-run reproduction.

| Check | Result |
| --- | --- |
| `make verify` | Passed: lint, build, all workspace typechecks, package validation |
| Vitest, as part of verification | **1,515 passed, 3 skipped**, 112 files |
| `node autk-plot/test/run-browser.mjs` | **665 passed**, first audit invocation passed |
| `npm run test:webgpu --workspace=@urban-toolkit/autk-compute` | **15 GPU cases passed**, real Apple/Metal adapter |
| `npm run pack:packages` + `npm run test:packages` | Passed: six tarballs, external install, Bundler/Node16/NodeNext type resolution, Node import checks, browser bundling |
| Direct CommonJS loading of the four advertised UMD entries | Passed: core, map, plot, compute |
| `tsc --noUnusedLocals --noUnusedParameters --noEmit --skipLibCheck` for each source package | Passed for core, db, map, compute, plot |
| Static relative-import/re-export reachability from source entry points | 253 TypeScript files scanned; only `duckdb-node.ts` outside the ordinary index graph, intentionally selected by the Node build |
| `npm audit --json` against the installed lockfile | **0 known advisories**; not a complete security or license audit |
| Targeted probes | Confirmed the CRS split, SQL identifier issue, compute type-export gap, failed plot-update behavior, and Node invocation limitation described below |

The expected DuckDB `TopologyException` printed by the precision regression remained a passing negative test, not a failure. Browser/GPU coverage above is not an assertion that every map-specific GPU fixture or every gallery page was visually exercised during this audit.

## Must fix before RC publication

### R1 — Shared core and runtime dependencies are bundled into dependent packages, splitting runtime registries and duplicating manifests

**Priority:** P1. **Confidence:** reproduced in built artifacts.

**Evidence:** `autk-map/vite.config.js` aliases core to sibling source and does not externalize it. The compute (`autk-compute/vite.config.ts`) and plot (`autk-plot/vite.config.js`) configurations likewise alias core; the DB build (`autk-db/vite.config.ts:78`) externalizes only `@duckdb/duckdb-wasm`, not core. `autk-core/src/crs.ts:19–36` owns the registration state through its bundled Proj4 instance. `autk-map/src/api.ts:104–108` explicitly promises names registered through core's `registerCrs()`.

Follow-up packaging checks confirmed that this extends to **all** runtime `dependencies` across the five source packages:

- `autk-core`, `autk-map`, `autk-plot`, and `autk-compute` have zero external imports in `dist/` (bundling `proj4`, `@turf/turf`, `d3`, `gl-matrix`, `earcut`, `rbush`, `@kninnug/constrainautor`, and `@urban-toolkit/autk-core`) while still listing them in `package.json` `dependencies`. `autk-plot/dist/autk-plot.js` is already 553 kB.
- `autk-db` bundles `@urban-toolkit/autk-core`, `@osmix/pbf`, `@turf/turf`, `apache-arrow`, and `geotiff` while declaring them in `dependencies`, and copies 75.4 MB of DuckDB WASM/worker assets into `dist/` while also depending on `@duckdb/duckdb-wasm`.
- `autk-db/package.json:48–52` pins `"@duckdb/duckdb-wasm": "^1.33.1-dev57.0"` (a caret-ranged `dev` prerelease) and `"apache-arrow": "^21.2.0"` while `@duckdb/duckdb-wasm` depends on `apache-arrow@^17.0.0`.
- All five source packages import `'geojson'` in reachable published `.d.ts` files, yet none lists `@types/geojson` in `dependencies` (and `autk-plot/package.json` omits it even from `devDependencies`). CI currently masks this because `test-packages.mjs` installs all six tarballs into one flat `node_modules` where `@turf/turf` hoists `@types/geojson`; strict package managers (pnpm, Yarn PnP) or single-package installs can fail typechecking.
- `autk-core`, `autk-map`, `autk-plot`, and `autk-compute` emit UMD bundles with hyphenated `lib.name` (`'autk-map'`, etc.) and no `rollupOptions.output.globals`; externalizing `@urban-toolkit/autk-core` requires either configuring explicit UMD globals or aligning on ESM-only builds like `autk-db` and `autk`.

The following probe succeeded in core and failed in the built map:

```js
import { registerCrs, createCoordinateTransform } from './autk-core/dist/autk-core.js';
import { AutkMap } from './autk-map/dist/autk-map.js';
registerCrs('AUTARK:AUDIT_LOCAL', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
createCoordinateTransform('EPSG:4326', 'AUTARK:AUDIT_LOCAL')([-74, 40.7]); // succeeds
new AutkMap({}, { crs: 'AUTARK:AUDIT_LOCAL', showUi: false });
// Unsupported workspace CRS. Validation fails before the dummy canvas is used.
```

**Impact:** consumers follow the documented API but different modules disagree about registered coordinate systems (and cross-package `instanceof` checks such as `Camera`/`EventEmitter` can diverge). Double-shipping bundled dependencies bloats installs and risks version splits, while missing `@types/geojson` breaks strict-layout consumers. Workspace/source-alias tests and flat import-only consumer tests do not catch these failures.

**Required action:** establish one runtime ownership policy for core and its dependencies. Externalize `@urban-toolkit/autk-core` (and align bundled vs declared `dependencies`) in published module builds; add `@types/geojson` to `dependencies` wherever published `.d.ts` files import `'geojson'`; review the `@duckdb/duckdb-wasm` prerelease pin and Arrow v17/v21 split; and explicitly decide/document the standalone UMD loading contract (globals vs ESM-only). Preserve correct declarations and test all supported entry formats and isolated single-package installs.

**Acceptance:** install the six tarballs outside the monorepo (both together and per-package under strict dependency isolation); register a custom CRS once through core/umbrella, then ingest data and initialize the map with it successfully. Include both named and PROJ/WKT paths. Verify the umbrella does not create another registry.

### R2 — Stable-only release automation cannot produce the requested RC safely

**Priority:** P1, explicit RC blocker. **Confidence:** confirmed in release code.

**Evidence:**

- `.github/scripts/prepare-release.mjs:8–9` rejects `semver.prerelease(version)`.
- `.github/scripts/release.mjs:27` rejects prerelease artifacts.
- `release.mjs:86–91` validates finalization against npm `latest`.
- `release.mjs:185` stages with `--tag=latest`.
- `release.mjs:133–142` creates stable GitHub Releases and marks them Latest; existing prereleases are rejected.
- `.doc/NPM-RELEASE.md` documents this stable-only policy.
- Follow-up checks also identified additional release-pipeline hazards:
  - `release.mjs:167` and `.github/scripts/resolve-release-run.mjs:15,21` compare `head_sha` only against `head_sha^`. A multi-commit push to `main` (e.g., version bump followed by a release-notes or fixup commit) makes `selectReleasePackages` see no version diff and silently skip the release.
  - `release.mjs:192` reads `.doc/RELEASE-${version}.md` only during `finalize` — *after* all six packages have already been approved with 2FA and become immutable on npm.
  - `.github/scripts/validate-packages.mjs:77,86–93` scans only `dist/browser.js` for Node built-in leaks (skipping the 30+ code-split `dist/db-vendor-*.js` chunks) and only matches `from '...'` in `.d.ts` escape checks (missing inline `import('...')` types and `/// <reference path="..." />`).
  - `.github/scripts/esm-declarations.mjs:19` uses `!extname(path)`, which would skip rewriting relative imports for dotted filenames such as `./foo.types`.

**Impact:** changing versions by hand is insufficient. Bypassing the initial guard still leaves incorrect dist-tag/finalization behavior. A candidate must not replace the stable release that normal npm users install, and a missing release-notes file or multi-commit push can silently abort or break finalization after npm publication.

**Required action:** introduce a reviewed prerelease channel through preparation, artifact validation, preflight, staging, finalization, and GitHub Release creation. Keep existing authorization, integrity, provenance, six-package coordination, and approval requirements. Validate `.doc/RELEASE-${version}.md` before staging, avoid relying solely on `HEAD^` for release detection, and harden `validate-packages.mjs` / `esm-declarations.mjs`. Resolve the current stable-only Latest policy explicitly; do not silently weaken it.

**Acceptance:** dry-run/test `5.0.0-rc.1` end to end against mocked registry/GitHub responses (including multi-commit push and missing-notes negative tests); npm tag `next` (or another explicitly chosen prerelease tag), GitHub `prerelease: true`, and no promotion of stable `latest`/GitHub Latest. Promotion to 5.0.0 must require a separately authorized stable release.

### R3 — Public usage rights are unspecified in repository and npm metadata

**Priority:** release-policy blocker. **Confidence:** confirmed inventory; legal interpretation requires the owner.

**Evidence:** no root/package `LICENSE` or `LICENCE` file was found. None of the six package manifests has a `license` field. Their `files` lists contain `dist` and `README.md`, with no project license file available for automatic inclusion.

**Impact:** a public repository and downloadable package do not themselves establish an explicit reusable software license. This can block external institutional/company adoption even if the code works.

**Required action:** the maintainers must choose the license and copyright notice, add the actual license text and appropriate SPDX metadata, and inspect the packed tarballs. Review third-party code, bundled dependencies, and separately distributed data/imagery rights independently. Do not infer a project license from a dependency's license.

**Acceptance:** each of the six tarballs contains the intended license/notice and metadata, and documentation explains any separate asset/data obligations. This report is not legal advice.

### R4 — SQL identifiers, expressions, and raw-query boundaries across `autk-db` are unquoted or bypassable

**Priority:** P1, data-integrity/security boundary. **Confidence:** reproduced with the built Node DB and confirmed across all `autk-db` use cases.

**Evidence:** `autk-db/src/db.ts:217–246` interpolates `name` into both `CREATE SCHEMA ... ${name}` and `USE ${name}` without quoting or validation (breaking even its own JSDoc example `db.setWorkspace('my-analysis', ...)` at `db.ts:214`).

In a new disposable in-memory DB:

- `setWorkspace('release-candidate')` rejected with a SQL parser error despite the API taking an unrestricted string.
- `setWorkspace('audit_rc; CREATE TABLE audit_probe AS SELECT 1 AS n; --')` was accepted.
- Inspecting `information_schema.tables` through the connection found `audit_probe` in both `autk` and `audit_rc`.

A systematic follow-up inventory across `autk-db/src/` confirmed there is no shared SQL identifier/literal quoting helper in `autk-db/src/utils.ts`, and unquoted interpolation is systemic:

- **Workspace, table, column, index, and CRS interpolations** occur unquoted across `db.ts` and nearly every use case (`load-csv`, `load-json`, `load-geojson`, `load-geotiff`, `build-heatmap`, `drop-table`, `get-layer`, `get-layer-bbox`, `get-raster`, `get-table`, `load-osm-layer`, `load-osm-overpass`, `load-osm-pbf`, `spatial-join`, `update-table`, `raw-query`, and internal OSM helpers).
- **Unvalidated SQL expressions:** `autk-db/src/use-cases/spatial-join/queries.ts:381` interpolates `aggregateFn` directly as `${aggregateFunction}(...)` without an allowlist and interpolates `nearDistance` (`:109, :576`) without `Number.isFinite()`; `autk-db/src/use-cases/update-table/interfaces.ts:90–94` passes non-`properties.*` `idColumn` strings verbatim as SQL.
- **Bypassable `RawQueryUseCase.validateQuery()`:** `autk-db/src/use-cases/raw-query/use-case.ts:48–60` only checks that the trimmed string starts with `select`/`with` and excludes 8 keywords. Multi-statement queries can append `COPY`, `ATTACH`/`DETACH`, `EXPORT DATABASE`, `PRAGMA`, `SET`, `LOAD`/`INSTALL`, `CALL`, or `USE`; meanwhile legitimate `SELECT replace(...)` queries or string literals containing `'delete'`/`'update'` are falsely rejected. `output.tableName` (`:28–30`) is also interpolated unquoted.
- **Overpass QL injection:** `autk-db/src/use-cases/load-osm-overpass/use-case.ts:514–527, :599, :730` interpolates `queryArea.geocodeArea` and `queryArea.areas[]` unescaped into double-quoted Overpass QL strings.

**Impact:** names or query parameters from a UI/configuration can execute unintended DuckDB statements, poison stored workspace state, or break valid hyphenated/quoted names. This demonstration concerns the application's DuckDB instance (and Overpass queries), not a claim of remote server compromise or arbitrary OS execution—though in Node.js, a `COPY` bypass in `rawQuery` can touch local files.

**Required action:** introduce shared identifier-quoting and string-literal-escaping helpers (or a documented validated identifier grammar) everywhere identifiers/literals enter SQL across `autk-db/src/`. Allowlist `aggregateFn`, validate numeric parameters (`Number.isFinite`), quote `idColumn`, harden `RawQueryUseCase` (reject multi-statement execution and expand/tokenize the read-only check, or document the exact boundary), and escape Overpass QL area strings. Validate before any state/SQL mutation.

**Acceptance:** ordinary supported names work consistently; reserved words/hyphens are safely quoted or rejected clearly; semicolons/quotes cannot execute additional statements in workspaces, tables, columns, joins, updates, or `rawQuery`; registry state and active schema remain unchanged on failure.

### R12 — `ComputeRender.uploadLayerToGpu()` misclassifies 2D geometry as 3D, corrupting object-level visibility

**Priority:** P1, silent numerical/data corruption. **Confidence:** confirmed in source.

**Evidence:** `autk-compute/src/compute-render.ts:495,507` determines vertex dimensionality in `uploadLayerToGpu()` (used when `aggregation.type === 'objects'`) via:

```ts
const is2D = g.position.length % 2 === 0 && g.position.length % 3 !== 0;
```

In contrast, `uploadMergedLayerToGpu()` (`compute-render.ts:571`, used for `aggregation.type === 'classes'`) explicitly uses `const dimension = layerMesh.layer.type === 'buildings' ? 3 : 2;`. `TriangulatorPolygons` and `TriangulatorPolylines` always emit 2D `[x, y, ...]` arrays (`autk-core/src/triangulator-polygons.ts:92`, `triangulator-polylines.ts:102`).

Related `autk-compute` defects found in the same pass:

- `ComputeRender.run()` (`compute-render.ts:146–223`) never wraps GPU work in `submitInErrorScopes()` (unlike `ComputeGpgpu.runCompute()` at `compute-gpgpu.ts:145`), so WebGPU validation/OOM errors silently resolve with all-zero metrics.
- `ComputeRender.run()` (`compute-render.ts:105–107`) only checks `tileSize % 8 !== 0`, letting `tileSize <= 0` (`0`, `-8`) pass and produce `Infinity`/negative texture dimensions.
- `ComputeRender.run()` (`compute-render.ts:135–184`) and `createBuffer()` (`compute-pipeline.ts:46–62`) leak `GPUBuffer`s / `GPUTexture`s if an upload or allocation throws before entering the cleanup `try/finally` block.
- `ComputeGpgpu` (`compute-gpgpu.ts:489–527, 691–728`) emits illegal `array<f32, 0>` WGSL and 0-byte storage buffers when `attributeMatrices` (`rows: 'auto'`) receives all-empty arrays (or non-positive fixed dimensions).

**Impact:** any 2D polygon or polyline feature whose vertex count is a multiple of 3 (3, 6, 9, … vertices → 6, 12, 18 floats) has `length % 3 === 0`, so `is2D` evaluates to `false`. Coordinates are copied verbatim as XYZ triples instead of padded `(x, y, 0)` vertices, scrambling geometry and corrupting `vertexCount` index rebasing during object-level visibility analysis.

**Required action:** use explicit layer dimensionality (`layerMesh.layer.type === 'buildings' ? 3 : 2`) in `uploadLayerToGpu()`, skip 0-index features consistently, wrap `ComputeRender.run()` in `submitInErrorScopes()`, reject `tileSize <= 0`, track GPU allocations incrementally for `finally` cleanup, and guard zero-sized array/matrix bindings in `ComputeGpgpu`.

**Acceptance:** unit and WebGPU regression tests cover 2D polygons/polylines with 3, 6, and 9 vertices under `aggregation.type === 'objects'`, invalid `tileSize` values, empty `attributeMatrices`, and GPU error-scope propagation.

### R13 — DOM XSS in `autk-plot` provenance path view

**Priority:** P1, client-side security boundary. **Confidence:** confirmed in source with concrete built-in taint path.

**Evidence:** `autk-plot/src/provenance/path-view.ts:163–186, 204–206` renders provenance stage names and labels via D3 `.html(...)` (`innerHTML`):

```ts
.html((d) => d.kind === 'stage'
    ? `<strong style="color:${PlotStyle.provenanceStroke}">${stageName(d.text)}</strong><span>${d.detail}</span>`
    : `<span>${d.text}</span><span style="font-size:10px">${d.detail}</span>`);
```

`stageName()` only replaces `^D(\d+)$` with `D<sub>$1</sub>` and performs no HTML escaping. In the built-in `hierarchy` preset (`treemap`, `sunburst`, `stackedbar`), `autk-plot/src/transforms/presets/hierarchy.ts:126` passes dataset column names directly as `levelLabels` into `hierarchyProvenance` (`transforms/provenance.ts:338`), flowing unmodified into `step.label` → `d.detail` → `.html(...)`. Custom transforms (`registerTransform`) similarly pass `stage.name`, `stage.label`, and `relation.source` unescaped.

**Impact:** opening the provenance panel on a dataset with untrusted/user-uploaded column names (e.g., CSV headers) or custom transform labels containing HTML markup injects arbitrary HTML/script into the host application DOM.

**Required action:** replace `.html(...)` in `path-view.ts` (lines `139` and `183–185`) with safe DOM/D3 `.append()` and `.text()` node construction (creating a `<sub>` element programmatically when `/^D(\d+)$/` matches).

**Acceptance:** browser test renders a hierarchy plot with column names containing `<img src=x onerror=...>` and verifies the provenance panel displays literal escaped text with no injected elements.

## Should fix before broad 5.0.0 exposure

### R5 — Database lifecycle, global raster store, and metadata state drift lack safe ownership

**Evidence:** `AutkDb.init()` (`autk-db/src/db.ts:161–202`) creates a new engine and connection. `duckdb-browser.ts` creates a Worker. There is no `AutkDb.destroy()`, `dispose()`, or `close()` API. Tests such as `usecases/test/urbane-drilldown.test.ts:25–26` cast into private `conn` and separately terminate the engine. Calling `init()` again overwrites owned references without cleanup. Initialization errors also lack a wrapper-level rollback.

Follow-up checks found three related ownership/state bugs:

- **Leaked workers on failed startup:** neither `autk-db/src/duckdb-browser.ts:66–73` nor `autk-db/src/duckdb-node.ts:26, 58–60` terminates the worker if `db.instantiate(...)` throws (leaving a running Web Worker or Node worker thread that keeps the Node event loop alive).
- **Module-global `rasterStore` singleton:** `autk-db/src/raster-store.ts:25–41` stores `CompactRasterPayload` in a module-level `Map` keyed only by `` `${workspace}.${tableName}` ``. Separate `AutkDb` instances in the same tab/process overwrite each other's rasters, dots in workspace/table names collide, and discarded instances leak all `Float32Array` band arrays permanently.
- **Metadata state drift on SQL failure:** `removeLayer()` (`autk-db/src/db.ts:947–963`) ignores the `{ success: false }` return value from `DropTableUseCase` and unconditionally deletes metadata and raster entries. `setWorkspace()` (`:223–246`), `loadOsm()` (`:341–526`), `loadOsmLayer()` (`:600–610`), `loadGeoTiff()` (`:664–675`), and `buildHeatmap()` (`:982–991`, `build-heatmap/use-case.ts:247–285`) similarly mutate `this.workspaces` or `rasterStore` before fallible SQL/post-processing steps.

**Impact:** SPA route mounts, notebooks, retries, multi-instance pages, and failed operations have no supported way to release workers/connections or isolate raster payloads, and failed SQL calls can leave in-memory metadata diverged from DuckDB. This differs materially from map/plot `destroy()`.

**Recommendation:** add an idempotent asynchronous lifecycle API, define repeated/concurrent init behavior, terminate workers on failed `instantiate()`, scope raster storage per `AutkDb` instance (and clear it on dispose), and commit metadata mutations only after SQL succeeds (or roll back on failure). Do not add a meaningless destroy method to compute merely for naming symmetry: compute deliberately shares a device and cleans per-run buffers.

**Acceptance:** initialize/dispose repeatedly, dispose after failed spatial-extension or WASM instantiation, verify worker/connection/raster-memory counts do not accumulate, confirm two `AutkDb` instances do not collide on raster tables, and verify failed drops/loads preserve metadata parity. Tests must no longer depend on private members for routine cleanup.

### R6 — Raster export violates its declared geometry nullability

**Evidence:** `getRaster()` returns `FeatureCollection<null>` at `autk-db/src/db.ts:695`. `getLayer()` declares `Promise<FeatureCollection>` at line 719 and casts the raster return through `unknown` at line 730. In contrast, map's `LoadCollectionParams.collection` explicitly allows `Geometry | null` (`autk-map/src/api.ts:96–104`).

**Impact:** TypeScript consumers of `getLayer()` are told `feature.geometry` is non-null when compact rasters actually return null. A correctly typed consumer can therefore crash on `feature.geometry.type`.

**Recommendation:** expose truthful nullable/discriminated return types or overloads, then migrate downstream type guards. Keep the unified getLayer path and its raster extent semantics; removing raster support is not the fix.

**Acceptance:** a compile-time consumer must narrow raster/null geometries before accessing `.type`; map and compute ingestion types must match their actual supported data.

### R7 — Plot replacement, resize, and teardown mutate or leak state

**Evidence:** `autk-plot/src/plot-base-interactive.ts:193–205` replaces `_sourceFeatures`, clears selection/brush state, and only then calls `draw()`. Both that method and `plot.ts:153–158` advertise “Never throws.”

A browser probe selected feature 0 in a valid scatterplot and replaced the collection with data missing axis `x`. `updateCollection()` threw `attributes.axis[0] "x" does not exist`; selection became `[]`; a subsequent `draw()` threw again because the invalid data remained installed.

Follow-up checks identified additional `autk-plot` state and lifecycle bugs:

- **Stale hover across `updateCollection()`:** `plot-base-interactive.ts:193–206` never resets `_hoveredMark`, `_hoverFeatureIds`, or `_hoverPainted`, causing prior external hover indices to paint onto the new dataset or trigger spurious empty hover emissions.
- **Host-element listener & `rAF` leaks on `destroy()`:** `hoverEvent()` (`plot-base-interactive.ts:716–718`) attaches `pointerleave.autkHoverClear` / `pointercancel.autkHoverClear` directly onto the caller-owned host `this._div`, but `destroy()` (`:128–135`) only calls `this._div.replaceChildren()` without detaching listeners on `this._div` (retaining the plot closure in memory). `followHostWidth()` (`:146–151`) keeps its `rAF` id in a local variable so `destroy()` cannot cancel a queued resize frame; `RegisteredPlot.destroy()` (`plots/registered.ts:606–611`) leaves `_annotationLayout` pointing to detached SVG nodes.
- **Resize clobbers local grouped/series selection:** `resizeToHost()` (`plot-base-interactive.ts:160–171`) calls `syncSelectedMarksFromFeatures()` immediately after `draw()`, expanding a single-series local selection across all series sharing those source IDs.
- **Concrete plot edge cases:** `linechart.ts:73–78` collapses the entire `y` domain to `[NaN, NaN]` if any single row is `NaN`/`undefined`; `scatterplot.ts:88–90` produces `[NaN, NaN]` domains on empty collections; `barchart.ts:117–118` emits invalid negative `<rect height>` on negative values without an explicit `yDomain`; `RegisteredPlot.resolveSize()` (`plots/registered.ts:648–659`) mutates `_transformConfig.options` in place.

**Impact:** callers cannot treat a rejected update as leaving the old plot usable, successful updates/resizes can corrupt hover or series-scoped selection, and mounting/unmounting plots leaks host-element listeners and closures. The documentation also gives the wrong exception contract.

**Recommendation:** validate the replacement before committing data/interaction changes (or implement rollback), clear hover state on valid replacement, detach host-element listeners and cancel pending resize frames on `destroy()`, preserve series-scoped local selections on resize, harden empty/`NaN`/negative domain calculations, and document actual validation errors.

**Acceptance:** invalid replacement throws a useful error while preserving old data, marks, selection, and drawability; valid replacement clears stale hover and follows a documented selection policy; `destroy()` removes all listeners on the host `div`; resize preserves single-series selection; empty/`NaN`/negative inputs render cleanly.

### R8 — Public configuration and return types are not all name-importable across the five source packages

**Evidence:** `RenderViewSampling` and `RenderAggregation` are defined in `autk-compute/src/api.ts:35,91` and used by public configuration fields, but are not re-exported from `src/index.ts`. A package-name consumer importing those types produced **TS2305** for both names. The exports map blocks unsupported deep-import workarounds.

A full compiler-API audit of all five source packages found the same pattern across every module:

- **`autk-compute`:** `RenderViewSampling`, `RenderAggregation` (`api.ts:35,91`), `ViewOrigin`, `CameraSample` (`viewpoint.ts:25,34`), and `GpuPipeline` (`compute-pipeline.ts:22`).
- **`autk-core`:** `ColorScale`, `SamplingDomain` (`colormap.ts:34–35`, used across public `ColorMap` static methods).
- **`autk-db`:** `CategoricalRgbPalette` (`use-cases/load-geotiff/interfaces.ts:4`, used by `LoadGeoTiffParams.categoricalRgb`).
- **`autk-map`:** `TileStoreStats` (`tile-store.ts:53`, returned via `TerrainTileStats.store`), plus `TileLayer`, `TileLayerOptions`, `TileSelectionOptions`, and `TerrainImageryDetail` (via exported `LayerManager.addTileLayer`).
- **`autk-plot`:** `AxisTickOptions` (`api.ts:41`), `Interval`, `OnAxis` (`annotations.ts:8–9`), `ReduceBucketsOptions` (`transforms/kernel.ts:37`), `ScaleChannel`, and `ResolvePlotDomain` (`plots/registered.ts:45–47`).

(The umbrella `@urban-toolkit/autk` uses `export *` per subpath with no collisions, so every gap above propagates verbatim through `@urban-toolkit/autk`.)

**Impact:** consumers cannot import named types that appear directly in public method/config signatures to build reusable typed helpers.

**Recommendation:** audit every named type appearing in an exported function/class/interface signature across all five source packages, distinguish supported public configuration/result types from internal implementation structures, export the intended public names through each package and the umbrella subpaths, and cover them in the isolated type consumer tests.

### R9 — Production database asset loading silently switches to a third-party CDN

**Evidence:** `autk-db/src/duckdb-browser.ts:28–50` uses sibling worker/WASM assets only for file URLs, localhost/loopback, and `.local` hosts. Other HTTP(S) hosts always use `duckdb.getJsDelivrBundles()`, even if the deployment serves the emitted assets.

**Impact:** a normal production deployment has different worker/WASM network dependencies from local testing. Self-hosted/offline/restricted-CSP consumers cannot choose their own assets through this loader. CDN-transformed modules do need a fallback, but a non-local hostname is not evidence that sibling assets are unavailable.

**Recommendation:** expose/document asset resolution, default appropriately for ordinary built deployments, and explicitly support CDN transformation rather than treating all public hosts as CDN transforms.

**Acceptance:** test localhost, ordinary self-hosting with CDN blocked, custom asset paths, CSP failures, and transformed CDN imports. Check actionable errors and worker cleanup.

### R10 — Equivalent mutation failures use incompatible public contracts

**Evidence:** map methods frequently return `void` and ignore/log invalid input: unknown layers in `updateRenderInfo()` (`map.ts:1085–1087`), tile-load exceptions (`476–499`), and malformed raster updates (`751–845`). DB loaders and compute runs reject promises; plot replacement/validation throws synchronously, sometimes contrary to documentation.

**Impact:** applications cannot reliably implement uniform import/update error handling. A map load can fail without a return value/error that a caller can distinguish from success. An onError-only console message is not an application contract.

**Recommendation:** distinguish harmless no-ops (e.g. removing an already removed object) from failed explicit loads/updates. Define one documented error vocabulary and consistent error signaling for related operations, with a migration plan for changed map semantics. Do not mechanically make every method async or every operation return the same type.

**Acceptance:** negative consumer tests assert return/error and state-preservation contracts, not just console output.

### R11 — Node.js database startup, `HttpCache`, and worker adapter fail under Node runtimes

**Evidence:**

- `autk-db/src/duckdb-node.ts:24–27` constructs a CommonJS `require(...)` worker using `new NodeWorker(stub, { eval: true })`. Under Node 26.13.0, initializing the built DB through `node --input-type=module` failed in the worker with `require is not defined in ES module scope`, leaving the top-level initialization await unsettled. The same initialization in an ordinary `.mjs` file succeeded.
- `autk-db/src/http-cache.ts:55–63` checks `if ('caches' in self && !this.cache)` outside `try/catch` (despite its JSDoc claiming *"Never throws"*). In Node.js, `self` is undefined and throws `ReferenceError: self is not defined` (which forced `usecases/test/urbane-drilldown.test.ts:19` to `vi.stubGlobal('self', globalThis)`).
- `autk-db/src/duckdb-node.ts:28–49` keys its `listeners` map solely by `handler` and ignores `_event` in `removeEventListener(_event, handler)`, leaking listeners when a handler is attached to multiple events or detaching the wrong event; unexpected worker `'error'`/`'exit'` events are also unhandled.

**Impact:** import smoke tests pass, but real Node.js consumers hit crashes in `HttpCache` when `self` is not shimmed, hang indefinitely under `node --input-type=module`, and risk listener leaks or uncaught worker errors.

**Recommendation:** replace `self` with `globalThis` in `HttpCache`, make worker module mode/exec arguments explicit, key the worker adapter's listener map by `(event, handler)`, reject `init()` reliably on worker startup/exit errors, and add actual DB initialization + fetch/cache tests to the isolated Node consumer suite without shimming `self`.

### R14 — `AutkMap` GPU device singleton poisoning and teardown races

**Evidence:**

- **Poisoned WebGPU device cache:** `autk-map/src/renderer.ts:283–313` caches `Renderer._sharedDevicePromise` statically with no `device.lost` handler (unlike `autk-compute/src/device-manager.ts:50–55`) and never resets `Renderer._sharedDevicePromise = null` in its `catch` block (`:307–310`). One GPU device loss or transient acquisition failure permanently breaks all future `AutkMap` instances on the page.
- **`destroy()` during in-flight `init()`:** `autk-map/src/map.ts:310–329` checks `if (this._isDestroyed) return;` before `await this._renderer.init()`, not after. Fast unmount (e.g., React StrictMode) marks `_isDestroyed = true`, then `init()` resumes and permanently leaks GPU textures, capture-phase `document`/`window` event listeners, UI DOM nodes, and a `ResizeObserver`.
- **Unhandled rejection & post-destroy mutation in picking:** `autk-map/src/map-picking.ts:170–192` chains `.then(...).finally(...)` on `readPickingResults()` with no `.catch()`, causing an unhandled promise rejection when `map.destroy()` destroys the readback buffer mid-`mapAsync`. Click resolution also lacks `_isDestroyed` / removed-layer checks, and `destroy()` never clears `this._picking.cachedPick` or `this._layerManager`. Similarly, `TerrainRenderer` (`renderer-terrain.ts:838–881`) lacks a `destroyed` guard for in-flight readbacks.
- **Reentrancy, stale hover, partial-load state, and DOM ID collisions:** `map.ts:1565–1597` sets `_isDestroyed = true` *after* `resetHover()` synchronously emits `MapEvent.HOVER`; `removeLayer()` (`:1143`) skips `resetHover()` when hover was set via `setHover()` without `isHover: true`; `loadCollection()` (`:361–363`) locks the map origin before validating inputs; `createLayer()` (`:1980–1988`) does not roll back `addLayer()` if `createPipeline()` throws; `map-ui.ts:377–501` assigns static DOM IDs (`autkMapUi`, `autkMapLegend`, etc.) that collide when multiple maps coexist on one page.

**Impact:** applications using multi-map dashboards, SPA route transitions, React StrictMode, or recovering from GPU resets can suffer permanent leaks, unhandled rejections, or unrecoverable map initialization failures.

**Recommendation:** clear `Renderer._sharedDevicePromise` on both `device.lost` and rejection; re-check `_isDestroyed` after `await` in `init()` and set `_isDestroyed = true` at the start of `destroy()`; handle readback cancellation in `MapPickingController` and `TerrainRenderer`; validate before locking map origin or committing layers; and scope `AutkMapUi` element IDs per instance.

**Acceptance:** unit/browser regressions cover GPU device loss recovery, `destroy()` called mid-`init()` and mid-pick, failed `loadCollection()`/`createLayer()` rollback, and two concurrent `AutkMap` instances on one page.

### R15 — Minor `autk-core` CRS edge cases, worker global assumptions, and doc drift

**Evidence:**

- `autk-core/src/crs.ts:8, 126–142`: `geographicTransforms` is an unbounded module-global `Map` keyed by full CRS strings; dynamic WKT/PROJ strings accumulate without eviction.
- `autk-core/src/crs.ts:16, 19–31`: `'EPSG:3395'` is registered directly with `proj4.defs(...)` without recording it in `registeredDefinitions`, so calling `registerCrs('EPSG:3395', <same def>)` throws instead of being idempotent.
- `autk-core/src/crs.ts:146–156`: `crsScaleAt()` uses clamped `latToMercatorY(lat + delta) - latToMercatorY(lat)`, dividing by zero and throwing at `lat >= ±85.0511°`; fast paths for `EPSG:4326`/`3395`/`3857` also skip the finiteness checks enforced by `createCoordinateTransform()`.
- `autk-compute/src/device-manager.ts:33`: uses `window.setTimeout` instead of `globalThis.setTimeout`, throwing `ReferenceError` in Web Workers.
- `autk-map/src/tile-source.ts:81–126, 146–156`: `urlTemplate` accepts arbitrary URL schemes (unlike `attribution`, which enforces `http:`/`https:`) and `{s}` subdomains are substituted without checking for authority/path delimiters.
- `README.md:33`: still references `example/` instead of `gallery/`.

**Impact:** low-frequency edge cases (polar projections, dynamic WKT inputs, Web Worker compute contexts, untrusted tile configs, and outdated README navigation) that are inexpensive to tighten before 5.0.0.

**Recommendation:** bound or LRU-cap `geographicTransforms`, register `'EPSG:3395'` through the same registry path, use `globalThis.setTimeout` in `device-manager.ts`, document/guard polar bounds and tile URL schemes, and update `README.md`.

## Cross-module API consistency decisions

These are public-contract decisions to settle before freezing 5.0.0, not all implementation bugs:

| Area | Current contract | Recommendation |
| --- | --- | --- |
| Entry points | Four functional libraries + shared core + umbrella/subpaths | Publish/test/version all six together; document which exports are stable application APIs versus advanced extension/internal APIs |
| Initialization | DB/map need `await init()`; plot constructs synchronously; compute obtains a GPU lazily | Keep genuine execution differences, but document ownership, readiness, and failure/cleanup rules consistently |
| Cleanup | Map/plot `destroy()`; DB none; compute shared device | Fix DB ownership (R5), document compute sharing; avoid artificial naming-only wrappers |
| Selection | Map and plot expose `setSelection()`/`setHover()`; map layer IDs + component indices versus plot source indices/shares | Keep provenance-aware plot behavior; document that indices are collection-local, not arbitrary GeoJSON/OSM IDs |
| Collection updates | Plot `updateCollection`; map load/update thematic/raster; DB table replacement | Define replacement versus value-only update and failure atomicity; do not pretend these operations are interchangeable |
| Identifier/config shape | DB uses `outputTableName`/`layerType`/`geojsonObject`; map uses layer `id`/`type`/`collection`; plot and compute use `collection` | Publish a shared terminology table; converge new APIs where meanings actually match, not by silently renaming established fields |
| Attribute paths | DB aggregate columns omit the properties prefix; map thematic examples use `properties.*`; plot bindings are properties-relative | Explicitly document path roots with equivalent examples; use distinct types/names if needed. Similar strings are not currently universally interchangeable |
| CRS | DB GeoJSON input defaults and map workspace-coordinate defaults differ intentionally | Preserve the useful DB→map workflow, clearly mark raw WGS84 input, and repair registry identity (R1) |
| Rasters | Null-geometry compact collections are intentional | Fix the DB return type (R6); preserve extent/band semantics rather than inferring vector geometry |
| Return/error behavior | DB metadata/results, map imperative void, compute returned collections, plot instance mutation | Standardize terminology and failure guarantees, not all return values (R7/R10) |
| Advanced surfaces | Map exports renderer/layer manager/layer/UI; plot exports base classes and registration/provenance utilities | Decide stability tiers and ownership responsibilities before 5.0.0. No evidence establishes that these exports are dead code |
| Supported environments | Root pins modern tooling; consumer manifests lack an explicit supported runtime policy | Separate build-tool minimums from browser, Node, TypeScript, UMD, worker, WASM, and CSP compatibility claims; test the chosen matrix |

## Legacy and dead-code findings

### Confirmed by automated checks

- Strict unused locals/parameters produced no diagnostics in any of the five source packages.
- The static relative-import/re-export graph found no detached implementation module except the intentional Node DB target. This check counts type imports and is not proof that every exported function is used by an application.
- No current `@deprecated` inventory emerged from the source scan that justifies bulk deletion.

### Do not remove without a separate compatibility decision

- `getRaster()` is still called by `getLayer()` for compact rasters.
- `duckdb-node.ts` is selected by the Node-specific DB build; ordinary entry reachability does not make it dead.
- `TriangulatorPolylines` and `PolylineBuilder` serve different compute/render geometry representations.
- Plot registration/provenance/base-class exports are extension surfaces; internal gallery usage is not a measure of downstream adoption.
- Gallery URL redirects and generated lab templates are compatibility/generated artifacts, not automatically dead source.

The older `.doc/DEPRECATED-API-CLEANUP-REPORT.md` is a historical removal record. Its baseline tables must not be read as a list of aliases that all still exist today.

## Migration inventory for 5.0.0

A comparison against tag `@urban-toolkit/autk@4.1.1` found **196 changed source paths** under the functional/core packages. The umbrella 4.1.1 tag is the published baseline used here. Do not announce current main as a patch-compatible continuation merely because manifests still say 4.1.1.

Examples requiring explicit migration coverage:

- Map's boolean `showUi` constructor has changed to an options object.
- Old terrain enable/disable entry points have been replaced with the current load/remove APIs.
- DB exports `DEFAULT_SOURCE_CRS`/`DEFAULT_WORKSPACE_CRS` instead of the earlier coordinate-format constant names.
- The prior deprecated-API report records changes to plot tick/color-map configuration, building part metadata, and raster limits; reconcile its migration instructions with the actual 4.1.1→5.0.0 public declaration diff.
- Series-aware plot selection/provenance, new annotations, and shared CRS registration need tested migration examples, not only release-note bullet points.

Generate and review a declaration/export diff for each package as an explicit gate. Compiler success of the repository is not proof that external 4.1.1 clients migrate correctly.

## Open pull requests review

Snapshot taken November 30, 2026 against `main` (`08010e4053913ccd6ca4cb270f7169aad0d35696`). Five open PRs exist, all authored by `ctsilva`, all targeting `main`, all passing CI (`Lint, test, typecheck, build, and validate packages`), and all currently unreviewed with `mergeable: true`:

| PR | Packages / scope | Summary | RC01 disposition |
| --- | --- | --- | --- |
| `#153` | `autk-core` (+31/−7, 2 files) | Fix `reprojectFeatureCollection` double-transforming shared coordinate array references | **Merge before RC01** (real bug fix, low risk) |
| `#154` | `autk-plot`, `usecases` (+30/−6, 5 files) | Apply `style.radius` (including `0`) to line and area chart points | **Merge after confirming `radius: 0` contract** |
| `#150` | `autk-core` (+374/−0, 4 files) | Add `NamedSelection`, `Place`, `Flow`, and ring/polygon containment helpers | **Hold for API alignment & correctness fixes** |
| `#151` | `autk-db`, `gallery`, + `#150` (+895/−0, 13 files) | Add `selectionSql`, `regionPredicate`, `sqlIdentifier`, and gallery `A09` | **Hold (stacked on `#150`); resolve API/CRS/`rawQuery` issues** |
| `#152` | `autk-map`, `gallery` (+593/−1, 10 files) | Add `AutkMap.screenToLonLat`/`lonLatToScreen`, `RegionDrawer`, and gallery `I04` | **Hold; fix rAF polling loop, input/camera edge cases & API** |

### Cross-PR dependencies and interactions with audit findings

- **Branch stacking (`#151` includes `#150`):** PR `#151` has 3 commits and embeds PR `#150`'s entire 4-file `autk-core` diff verbatim. Squash-merging or revising `#150` will create conflicts in `#151` unless `#151` is rebased afterward; merging `#151` directly supersedes `#150`. Both `#151` and `#152` also touch `gallery/catalog.ts`, `gallery/code.ts`, and `gallery/source.ts` (different hunks, clean today).
- **Interaction with R1 (bundled `autk-core`):** PR `#152` adds `AutkMap.screenToLonLat` / `lonLatToScreen` calling `crsToLonLat` / `lonLatToCrs` from `@urban-toolkit/autk-core`, and `RegionDrawer` imports `EventEmitter` from `autk-core`. Until R1 externalizes `autk-core`, custom CRSs registered via core will still fail in those new map methods in built artifacts. (`#151` uses `import type` only from `autk-core`, so it avoids runtime class duplication.)
- **Interaction with R4 (`rawQuery` & SQL quoting):** PR `#151` explicitly follows R4 by quoting column names with `sqlIdentifier`, **but** introduces a direct clash with `RawQueryUseCase.validateQuery()` (`autk-db/src/use-cases/raw-query/use-case.ts:54–55`): any layout column whose name matches the 8-word denylist (`update`, `delete`, `create`, `insert`, `alter`, `drop`, `truncate`, `replace`) is quoted by `selectionSql` (e.g., `"delete" IN (1)`) and then **rejected by `db.rawQuery()` with `NonSelectQueryError`**. PR `#151`'s DuckDB tests ran against `conn.query()` directly rather than `AutkDb.rawQuery()`, so this clash was not caught.
- **Interaction with R5 (DB cleanup):** Gallery example `A09` (`gallery/src/autk-map/named-selection-sql.ts:923`) instantiates `new AutkDb()` with no disposal hook, matching the missing lifecycle contract in R5.

### PR #150 — `feat(core): add named selections of places and flows`

**API disagreements & design questions:**

- **Dual selection models & ID semantics mismatch:** Existing `SelectionData` in `autk-map` and `autk-plot` uses 0-based collection indices (`number[]`). `NamedSelection` introduces a separate domain-ID selection (`{ kind: 'feature', layer, id }`), yet restricts `id` to `number`. Standard GeoJSON `Feature.id`, OSM typed IDs (`'way/123'`), and string zone codes (`'MN01'`, neighborhood names) are `string | number` and cannot be represented. Because `AutkMap`'s `MapEvent.CLICK` emits collection indices rather than feature property IDs, callers (as seen in `#151`'s `A09` example) must manually translate `selection[0]` → `features[i].properties.id` and clear map selection, making accidental index-vs-ID mixups likely unless the distinction is explicit in type/field names.
- **WGS84-only `LonLat` vs workspace CRS:** `NamedSelection` hardcodes `[longitude, latitude]` degrees with no CRS metadata, whereas `autk-core` and `autk-db`/`autk-map` support arbitrary workspace CRSs (`EPSG:3395`, `EPSG:3857`, custom PROJ/WKT).
- **Event naming divergence:** `NamedSelection` uses a raw lowercase string event (`'change'`), whereas `AutkMap` (`MapEvent`) and `AutkPlot` (`PlotEvent`) expose string enums. Decide whether new 5.0.0 APIs standardize on string literals or enums.
- **Upward doc coupling:** `autk-core/src/selection.ts` and `autk-core/README.md` directly reference `autk-db`'s `selectionSql` and `autk-map`'s `RegionDrawer`, coupling lower-level core docs to unmerged downstream symbols.

**Concrete implementation issues:**

- **32-bit FNV-1a hash used for equality (`samePlace`):** `selection.ts:122–136` defines `samePlace(a, b)` as `placeKey(a) === placeKey(b)`, comparing 32-bit `ringKey` hashes rather than actual vertices. A hash collision silently merges distinct regions or removes the wrong region; non-finite coordinates format as `'NaN'` and falsely compare equal because `addPlace()` does not validate rings.
- **Mutable references & spurious `clear()` events:** `addPlace()` stores caller-owned `Place` and `Ring` arrays without cloning (external mutation silently corrupts `places` and breaks `hasPlace`/`removePlace`). `clear()` (`:231–236`) emits `'change'` even when already empty, unlike `name`, `color`, `undo()`, and `removePlace()`.
- **Containment edge cases:** `ringSide()` (`:264`) uses exact floating-point equality (`===`) for on-edge checks, which frequently misses points on non-axis-aligned floating-point geographic edges despite claiming exact parity with DuckDB `ST_Covers`. `pointInGeometry()` (`:283–288`) uses a loose `{ type: string; coordinates?: unknown }` parameter instead of GeoJSON `Geometry`, throws `TypeError` on empty polygon rings (`rings = []`), and returns `false` for `GeometryCollection` (which `autk-db` uses for buildings).

### PR #151 — `feat(db): turn a named selection into a SQL condition`

**API disagreements & design questions:**

- **Standalone positional functions vs `AutkDb` method conventions:** Every other `autk-db` API is an `AutkDb` method taking an options object (`loadCsv({ ... })`, `spatialQuery({ ... })`, `rawQuery({ ... })`). PR `#151` exports three standalone positional functions (`selectionSql`, `regionPredicate`, `sqlIdentifier`) that emit raw SQL strings for manual `WHERE ${where}` interpolation into `rawQuery()`.
- **`sqlIdentifier` scoping:** `sqlIdentifier` is exported publicly from `autk-db` (good direction for R4), but lives inside `selection-sql.ts` with a `selectionSql:`-prefixed error message (`'selectionSql: a column name must be a nonempty string.'`) rather than being `autk-db`'s shared SQL quoting utility.
- **CRS & `GEOMETRY`-column mismatch with `AutkDb`:** `regionPredicate` builds a WGS84 `POLYGON` in degrees and requires scalar `[lon, lat]` columns, ignoring DuckDB `GEOMETRY` columns and workspace CRS (`EPSG:3395` meters by default). Tables loaded through `AutkDb.loadGeojson()` or `loadOsm()` (which store projected `geometry` columns without raw WGS84 `lon`/`lat` columns) cannot be queried by drawn region with `selectionSql`, and tables with projected scalar `x`/`y` columns silently return zero rows.

**Concrete implementation issues:**

- **Breaks with `AutkDb.rawQuery()` on denylisted column names** (e.g., `"delete"`, `"update"`, `"replace"`), as noted above.
- **Validation inconsistency on empty selections:** When `selection.places` is empty (or `selection.flows` is empty), invalid layout keys in `options.at` or `options.flow` (e.g., `at: ['typo']`) silently return `'false'` instead of throwing, whereas non-empty selections throw `no place called "typo"`.
- **Self-intersecting rings, stack spread, and scale:** Drawn polygons from `#152` are not checked for self-intersection, which can trigger DuckDB/GEOS `TopologyException` or diverge from `pointInRing`'s even-odd rule. `Math.min(...xs)` / `Math.max(...xs)` (`selection-sql.ts:552`) spreads onto the call stack (risking `RangeError` on very dense rings). `placesSql` copies the per-layer ID array on every place (`O(n²)`), reverses layer order via `unshift`, and `flow` accepts only a single `[from, to]` tuple and numeric feature IDs.

### PR #152 — `feat(map): draw regions and arrows over the map`

**API disagreements & design questions:**

- **Lifecycle ownership outside `AutkMap`:** `new RegionDrawer(map, host, options)` is instantiated and destroyed independently of `AutkMap`. Calling `map.destroy()` does not tear down attached drawers, leaving active `document` listeners, wheel forwarding, and animation frames hitting a destroyed map.
- **Event & type style mismatches:** Uses raw string event names (`'region'`, `'arrow'`) instead of `MapEvent`-style enums, and defines a private `type LonLat = [number, number]` instead of sharing `LonLat` / `Ring` from `autk-core`.
- **Flat-ground-only projection:** `screenToLonLat` and `lonLatToScreen` project onto `z = 0` (`elevation 0`), not loaded terrain elevation (documented, but drawn overlays will drift visually over 3D terrain when tilted).

**Concrete implementation issues:**

- **Continuous 60fps `requestAnimationFrame` SVG rebuild loop:** `region-drawer.ts:307–310` cancels and re-schedules `requestAnimationFrame(() => this.draw())` on *every* frame while `_points.length || _drag` is truthy—destroying and recreating all SVG DOM nodes 60 times/sec even while idle. This undermines `AutkMap`'s on-demand rendering design; it should redraw on pointer/wheel/camera-change events instead.
- **Pointer & keyboard input bugs:**
  - `down()` and `up()` (`:242–288`) do not check `event.button === 0`: right-clicking or middle-clicking adds polygon vertices and opens the browser context menu (`_svg` does not suppress `contextmenu`).
  - `pointercancel` is never handled: a cancelled drag leaves `_drag` stuck non-null and keeps the 60fps rAF loop running until `Escape`.
  - `up()` calls `this._svg.releasePointerCapture(event.pointerId)` (`:277`) without checking `hasPointerCapture(event.pointerId)`; a second touch/pointer ending mid-drag throws `NotFoundError`.
  - Global `document` `keydown` (`:166–170`) handles `Enter` and `Escape` even when a text input is focused (e.g., naming a selection) and fires across all active `RegionDrawer` instances on the page.
  - No post-`destroy()` guard (`setTool()` still mutates the detached SVG), and `_svg` assumes `host` has the exact same box/origin as `map.canvas` (padding/siblings misalign canvas-relative coordinates).
- **`AutkMap.screenToLonLat` / `lonLatToScreen` edge cases (`autk-map/src/map.ts:59–92`):**
  - Neither method checks `this._layerManager.hasOrigin`; on an empty map before `setView()`/`loadCollection()`, they silently project around `[0, 0]`.
  - `lonLatToScreen` does not check `if (!rect.width || !rect.height) return null` (returns `[0, 0]` on hidden/zero-size canvas), does not check clip-space depth `cz` for orthographic cameras (where `cw === 1`, failing its *"or `null` for a point behind the camera"* contract), and throws instead of returning `null` for out-of-domain inputs on custom Proj4 CRSs.
- **Gallery doc snippet bug:** `gallery/code.ts:502` destructures `const [lon, lat] = map.screenToLonLat(120, 80);` without handling the `| null` return type.

### PR #153 — `fix(core): reproject a position shared by two vertices once per vertex`

- **Assessment:** Genuine, high-value bug fix (`structuredClone` preserved shared coordinate array references such as `[...ring, ring[0]]`, causing `coordEach` to mutate and reproject the closing vertex twice). Clean diff, clear regression test, no API disagreements.
- **Minor edge case:** `reprojectCoordinates` (`autk-core/src/reproject-geojson.ts:14`) checks `typeof coordinates[0] === 'number'`, so an empty `Point` (`coordinates: []`) silently passes through as `[]` instead of failing validation in `transform()`, and a malformed non-numeric coordinate tuple like `['bad', 0]` recurses awkwardly. Checking `Array.isArray(coordinates[0])` (or dispatching by `geometry.type`) is slightly safer, though not a blocker.

### PR #154 — `fix(plot): let style.radius size line and area chart points`

- **Assessment:** Clean, focused usability fix with good browser test coverage and properly regenerated `usecases/src/provenance/lab-builtin-templates.ts`.
- **Minor API consistency notes:**
  - `style.radius: 0` hides points on `linechart` and `areachart` (`r = 0`), whereas on `scatterplot` it falls back to `5`. Both behaviors are documented in `api.ts` and `README.md`, but confirm whether this per-chart asymmetry is intended for 5.0.0.
  - At `r = 0`, brushing and series-path partial highlighting continue to work, but individual point hover/click and SVG `<title>` tooltips become unreachable (0-radius circles cannot be hit-tested). Other point-bearing series plots (`cumulativechart`, `densitychart`, `radar`) still hardcode point radii rather than reading `style.radius`.

## RC01 proposal and acceptance gates

Use **`5.0.0-rc.1`** as the npm version and **RC01** as the human-readable label. `5.0.0-rc.01` is invalid SemVer because a numeric prerelease identifier cannot have a leading zero.

1. **Resolve release blockers:** R1–R4 and R12–R13, plus explicit decisions/owners for R5–R11 and R14–R15. Prefer fixing DB lifecycle/raster-store isolation (R5), nullability (R6), plot rollback/leaks (R7), Node `HttpCache` (R11), and map device-loss/teardown races (R14) before broad candidate testing.
2. **Triage open PRs (`#150`–`#154`) and freeze public contracts:** merge `#153` (and `#154` once its `style.radius: 0` contract is confirmed) before RC01; hold `#150`–`#152` until their API disagreements (ID types, CRS/geometry-column model, `rawQuery` denylist clash, event/lifecycle conventions) and implementation bugs (`samePlace` hash equality, 60fps rAF polling, input/camera edge cases) are resolved—or defer them to post-5.0.0 minor releases. Freeze shared terminology, stable exports, environment support, error/state guarantees, lifecycle, and migration examples. Record breaking changes in `.doc/RELEASE-5.0.0-rc.1.md` and the eventual stable release notes.
3. **Implement the prerelease lane:** all six versions/internal references exactly `5.0.0-rc.1`; a non-latest npm tag; a GitHub prerelease using the umbrella tag; retain provenance, manual approval, integrity checks, and verified artifact reuse. Validate release notes existence before staging and remove the fragile `HEAD^`-only release diff assumption. Keep release authorization disabled until explicitly approved.
4. **Extend consumer regressions:** custom CRS across package boundaries and strict per-package installs (`@types/geojson`); nullable raster typing; exported option/return types across all five packages; actual Node DB startup, `HttpCache` (without shimming `self`), and cleanup; 2D object-aggregation polygons with 3/6/9 vertices; provenance XSS escaping; rejected-update rollback and hover/listener cleanup; map device-loss and `init()`/`destroy()` races; non-local browser assets; CommonJS/ESM promises matching supported formats.
5. **Verify the exact candidate from a clean environment:** CI-pinned tool versions, clean install, lint/types/build, full Vitest, full plot browser suite, compute and relevant map GPU fixtures, all six packed tarballs, and isolated consumers with no aliases or workspace links.
6. **Manually exercise representative applications:** installation through umbrella and independent packages, cold-start gallery, CSV import, linked selections, imagery/terrain, raster data, and Urbane baseline/proposal comparisons. Test rejected operations, reload/disposal, and constrained network/CSP conditions as well as happy paths.
7. **Publish only after explicit authorization:** stage/approve the exact verified tarballs; verify all six registry versions, prerelease tag, Git tags, integrity, provenance, and GitHub prerelease status. Do not move stable `latest`.
8. **Collect RC feedback before stable:** resolve blockers, document known limitations, and issue a new immutable candidate version for changed artifacts. Only a separately verified/authorized 5.0.0 may be promoted as stable/Latest.

## Scope limits and retained evidence

Audit logs/probes were saved locally under `/tmp/autark-5-audit-*` and ignored `.cache/audit-*` files. They are not release artifacts or permanent evidence archives; the relevant reproductions/results are recorded above. The npm tarballs were built locally at the audited SHA; no registry release was created.

Not performed: external-client inventory, a complete third-party license/SBOM review, every browser/OS/GPU combination, end-to-end OIDC staging/finalization against live services, every map GPU fixture, or a full visual review of every gallery. Published API exports were reviewed directly; a complete semantic compatibility proof of all source changes was not produced. Those limits should remain explicit when deciding whether to announce the release.
