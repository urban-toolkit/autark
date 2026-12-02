# Autark 5.0.0 RC01 — Pre-release audit

**Baseline:** `4161d941f7aa4994b72e8421e60a2cfc444e463f` (`main`, code unchanged at follow-up review `08010e4053913ccd6ca4cb270f7169aad0d35696`).

**Date:** November 29, 2026 (follow-up codebase verification added November 30, 2026).

**Decision:** **All audit findings (including Must-fix RC blockers and R10), held PRs (`#150`–`#152`), and the release/migration notes ([RELEASE-5.0.0-rc.1.md](RELEASE-5.0.0-rc.1.md), including the cross-module API contract reference) are complete.** Remaining work consists of final local browser/WebGPU verification and staging `5.0.0-rc.1` on the prerelease lane.

**Maintenance:** Resolved findings and integrated PRs have been removed from the outstanding work below. Original finding IDs are retained; the verification results describe the original audit unless stated otherwise.

**PRs `#150`–`#152` integration follow-up:** Integrated `NamedSelection` (`#150`, `autk-core`), `selectionSql`/`regionPredicate` + gallery `A09` (`#151`, `autk-db`), and `screenToLonLat`/`lonLatToScreen`/`RegionDrawer` + gallery `I04` (`#152`, `autk-map`) with all audit API alignments and bug fixes: `string | number` feature IDs, `SelectionEvent`/`RegionDrawerEvent` string enums, exact vertex equality and defensive cloning, epsilon edge tolerance and `GeometryCollection`/empty-ring containment, `geometry`-column + CRS support in `regionPredicate`/`selectionSql` (reusing internal `quoteSqlIdentifier` and validating layouts and self-intersections), event-driven `RegionDrawer` redraws (removing the 60fps idle rAF loop), auto-teardown on `map.destroy()`, pointer/keyboard/projection edge-case fixes, and `onExampleDispose` cleanup in `A09`/`I04`.

**Error-contract follow-up (R10):** Updated `AutkMap` explicit mutation methods (`loadCollection`, `loadTiles`, `updateThematic`, `updateRaster`, `updateRenderInfo`, and `updateColorMap`) to throw synchronous `Error`s on invalid inputs, duplicate IDs, or unknown target layers while rolling back/preserving existing map state, and kept `removeLayer('missing')` and repeated `destroy()` as silent idempotent no-ops. Added negative state-preservation tests in `autk-map/test/map-error-contracts.test.ts` and updated existing negative tests accordingly.

**Minor cleanups follow-up (R15):** Bounded `geographicTransforms` with an LRU cap, registered `EPSG:3395` through `registerCrs()` for idempotency, enforced finiteness on fast-path CRS conversions and polar-safe inward stepping in `crsScaleAt()`, switched `autk-compute/src/device-manager.ts` from `window.setTimeout` to `globalThis.setTimeout`, enforced tile URL schemes and subdomain validation in `autk-map/src/tile-source.ts`, and updated `README.md` to reference `gallery/`.

**Public type exports follow-up (R8):** Re-exported all missing public configuration and return types across `@urban-toolkit/autk-core`, `autk-db`, `autk-compute`, `autk-map`, and `autk-plot` (and by extension `@urban-toolkit/autk/*`) and added compile-time import checks in `test-packages.mjs`.

**Map lifecycle & GPU recovery follow-up (R14):** Cleared `Renderer._sharedDevicePromise` on rejection and `device.lost`, guarded `AutkMap.init()` after `await` and marked `_isDestroyed = true` at the start of `destroy()`, cancelled/guarded in-flight picking and terrain readbacks, rolled back origin and layer registration on failed `loadCollection()`/`createLayer()`, cleared hover unconditionally in `removeLayer()`, and scoped `AutkMapUi` DOM IDs per instance.

**Plot lifecycle & domains follow-up (R7):** Added atomic rollback and stale hover cleanup in `updateCollection()` (with updated JSDoc), detached host `div` hover listeners and cancelled queued resize `rAF` frames on `destroy()`, cleared `_annotationLayout` and preserved user-configured transform options in `RegisteredPlot`, preserved local series-scoped selection across resize, hardened `linechart` (`NaN`), `scatterplot` (empty), and `barchart` (negative) domains, and honored `style.radius` in `cumulativechart`, `densitychart`, and `radar`.

**Browser DB asset follow-up (R9):** Updated `duckdb-browser.ts` to default to sibling self-hosted assets on all ordinary `file:`/`http:`/`https:` deployments (limiting automatic jsDelivr selection to known module-transform CDNs such as `esm.sh`/`esm.run`/`cdn.skypack.dev`), added `AutkDbInitOptions` (`assetBaseUrl`, `duckdbBundles`, `useCdn`) to `AutkDb.init()`, and surfaced actionable CSP/asset-load errors with guaranteed worker/blob cleanup.

**Raster nullability follow-up (R6):** Updated `AutkDb.getLayer()` to return `Promise<FeatureCollection<Geometry | null>>` (removing the unsafe cast for compact rasters), exported `isVectorFeatureCollection()` from `@urban-toolkit/autk-db`, aligned `autk-map` (`UpdateThematicParams`) and `autk-plot` collection types to accept `Geometry | null`, migrated downstream narrowing across `gallery` and `usecases`, and added compile-time narrowing checks in `test-packages.mjs`.

**Node runtime follow-up (R11):** Replaced `self` with `globalThis` in `HttpCache`, stripped module-type flags from `NodeWorker` `execArgv` so DuckDB starts reliably under `node --input-type=module`, keyed the Node worker adapter listeners by `(event, handler)`, rejected `loadDb()` on unexpected worker startup `'error'`/`'exit'` events, and added unit + isolated `--input-type=module` consumer checks.

**Database lifecycle follow-up (R5):** Added idempotent `AutkDb.destroy()`, deduplicated/rolled-back `init()`, terminated workers on failed `db.instantiate()` in browser/Node loaders, replaced the global `rasterStore` singleton with per-instance `RasterStore`, and enforced SQL-before-metadata rollback in `removeLayer()`, `loadGeoTiff()`, `buildHeatmap()`, `loadOsm()`, and `loadOsmLayer()`.

**Release-pipeline follow-up (R2):** Implemented the prerelease channel (`next` npm dist-tag, GitHub `prerelease: true` with `make_latest: 'false'`), remote-tag baseline release detection for multi-commit pushes and finalize retries, pre-staging `.doc/RELEASE-${version}.md` validation, and hardened `validate-packages.mjs` / `esm-declarations.mjs` checks. Documented in [NPM-RELEASE.md](NPM-RELEASE.md).

**SQL safety follow-up:** `make verify` passed with 1,735 tests and 3 skipped across 122 files, including real DuckDB-Wasm boundary regressions. Packed ESM/CommonJS/UMD browser and isolated-consumer checks also passed. The supported-name and trusted-SQL contracts are documented in [DB-SQL-SAFETY.md](DB-SQL-SAFETY.md).

This is a repository-wide static/API/packaging review with targeted runtime reproductions, not a claim that every algorithm has been formally verified or that every line received a security review. The original audit changed only this report, not library code, package versions, release gates, Git tags, or registry state.

The product has four functional modules (`db`, `compute`, `map`, `plot`), but a coordinated release comprises **six npm packages**, including `autk-core` and the `autk` umbrella. All six currently declare version `4.1.1`; that does not mean current main is identical to the published 4.1.1 artifacts.

## Executive summary

The existing engineering checks are strong: builds, types, unit/integration tests, plot browser tests, hardware compute checks, artifact validation, and isolated consumer tests all passed in this audit. Security auditing of the installed lockfile reported zero known vulnerabilities.

Nevertheless, green tests currently miss important public-release problems:

Concrete remaining issues involve database resource ownership and global raster-store collisions, raster nullability, plot state mutation and listener leaks, missing public type exports across all five source packages, deployment-specific asset loading, error contracts, Node.js runtime failures (`HttpCache` and worker module mode), and `AutkMap` GPU device-loss poisoning and teardown races. `style.radius` now governs scatterplot, line and area chart points, but `cumulativechart`, `densitychart`, and `radar` still hardcode their point radii and ignore it.

**Remaining PRs from the audit snapshot:** the three-PR named-selection/drawing series (`#150`, `#151`, `#152`) introduces meaningful API disagreements, CRS/geometry mismatches, and interactive/SQL edge cases that should be settled before shipping in 5.0.0.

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
| Targeted probes | Reproduced the original SQL identifier issue and the remaining compute type-export, plot-update, and Node invocation limitations at the audit baseline |

The expected DuckDB `TopologyException` printed by the precision regression remained a passing negative test, not a failure. Browser/GPU coverage above is not an assertion that every map-specific GPU fixture or every gallery page was visually exercised during this audit.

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
| CRS | DB GeoJSON input defaults and map workspace-coordinate defaults differ intentionally | Preserve the useful DB→map workflow and clearly mark raw WGS84 input; keep cross-package registry and ingestion regressions in the consumer gates |
| Layer preparation | Polygon/building builders are shared, but polyline representations and mesh assembly remain separate in map and compute | Preserve cross-module default-geometry parity tests; consolidate genuinely common preparation incrementally without changing public APIs. Default-width agreement does not imply identical joins/caps or support for map-only building fallbacks, width overrides, or terrain in compute |
| Rasters | Null-geometry compact collections are intentional | Fix the DB return type (R6); preserve extent/band semantics rather than inferring vector geometry |
| Return/error behavior | DB metadata/results, map imperative void, compute returned collections, plot instance mutation | Standardize terminology and failure guarantees, not all return values (R7/R10) |
| Advanced surfaces | Map exports renderer/layer manager/layer/UI; plot exports base classes and registration/provenance utilities | Decide stability tiers and ownership responsibilities before 5.0.0. No evidence establishes that these exports are dead code |
| Supported environments | Build tooling and consumer runtimes have separate documented requirements in `.doc/PACKAGE-FORMATS.md` | Keep browser, Node, TypeScript, UMD, worker, WASM, and CSP compatibility claims aligned with the tested matrix |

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
- Map's explicit load/update methods (`loadCollection`, `loadTiles`, `updateThematic`, `updateRaster`, `updateRenderInfo`, `updateColorMap`) now throw synchronous `Error`s on invalid inputs, duplicate IDs, or unknown target layers instead of logging and returning silently, while preserving existing map state; `removeLayer` on an unknown ID and repeated `destroy()` remain silent no-ops.
- Old terrain enable/disable entry points have been replaced with the current load/remove APIs.
- DB exports `DEFAULT_SOURCE_CRS`/`DEFAULT_WORKSPACE_CRS` instead of the earlier coordinate-format constant names.
- The prior deprecated-API report records changes to plot tick/color-map configuration, building part metadata, and raster limits; reconcile its migration instructions with the actual 4.1.1→5.0.0 public declaration diff.
- Series-aware plot selection/provenance, new annotations, and shared CRS registration need tested migration examples, not only release-note bullet points.

Generate and review a declaration/export diff for each package as an explicit gate. Compiler success of the repository is not proof that external 4.1.1 clients migrate correctly.

## RC01 proposal and acceptance gates

Use **`5.0.0-rc.1`** as the npm version and **RC01** as the human-readable label. `5.0.0-rc.01` is invalid SemVer because a numeric prerelease identifier cannot have a leading zero.

1. **Settle remaining high-priority fixes:** explicit decisions/owners for R5–R11 and R14–R15. Prefer fixing DB lifecycle/raster-store isolation (R5), nullability (R6), plot rollback/leaks (R7), Node `HttpCache` (R11), and map device-loss/teardown races (R14) before broad candidate testing.
2. **Triage remaining PRs (`#150`–`#152`) and freeze public contracts:** hold `#150`–`#152` until their API disagreements (ID types, CRS/geometry-column model, `rawQuery` denylist clash, event/lifecycle conventions) and implementation bugs (`samePlace` hash equality, 60fps rAF polling, input/camera edge cases) are resolved—or defer them to post-5.0.0 minor releases. Freeze shared terminology, stable exports, environment support, error/state guarantees, lifecycle, and migration examples. Record breaking changes in `.doc/RELEASE-5.0.0-rc.1.md` and the eventual stable release notes.
3. **Prepare the candidate on the prerelease lane:** all six versions/internal references exactly `5.0.0-rc.1`; npm tag `next`; GitHub prerelease using the umbrella tag; retain provenance, manual approval, integrity checks, and verified artifact reuse. Keep release authorization disabled until explicitly approved.
4. **Extend consumer regressions:** nullable raster typing; exported option/return types across all five packages; actual Node DB startup, `HttpCache` (without shimming `self`), and cleanup; rejected-update rollback and hover/listener cleanup; map device-loss and `init()`/`destroy()` races; non-local browser assets; CommonJS/ESM promises matching supported formats.
5. **Verify the exact candidate from a clean environment:** CI-pinned tool versions, clean install, lint/types/build, full Vitest, full plot browser suite, compute and relevant map GPU fixtures, all six packed tarballs, and isolated consumers with no aliases or workspace links.
6. **Manually exercise representative applications:** installation through umbrella and independent packages, cold-start gallery, CSV import, linked selections, imagery/terrain, raster data, and Urbane baseline/proposal comparisons. Test rejected operations, reload/disposal, and constrained network/CSP conditions as well as happy paths.
7. **Publish only after explicit authorization:** stage/approve the exact verified tarballs; verify all six registry versions, prerelease tag, Git tags, integrity, provenance, and GitHub prerelease status. Do not move stable `latest`.
8. **Collect RC feedback before stable:** resolve blockers, document known limitations, and issue a new immutable candidate version for changed artifacts. Only a separately verified/authorized 5.0.0 may be promoted as stable/Latest.

## Scope limits and retained evidence

Audit logs/probes were saved locally under `/tmp/autark-5-audit-*` and ignored `.cache/audit-*` files. They are not release artifacts or permanent evidence archives; the relevant reproductions/results are recorded above. The npm tarballs were built locally at the audited SHA; no registry release was created.

Not performed: external-client inventory, a complete third-party license/SBOM review, every browser/OS/GPU combination, end-to-end OIDC staging/finalization against live services, every map GPU fixture, or a full visual review of every gallery. Published API exports were reviewed directly; a complete semantic compatibility proof of all source changes was not produced. Those limits should remain explicit when deciding whether to announce the release.
