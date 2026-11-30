# Autark 5.0.0 RC01 — Pre-release audit

**Baseline:** `4161d941f7aa4994b72e8421e60a2cfc444e463f` (`main`).

**Date:** November 29, 2026.

**Decision:** **No-go for RC publication until the four Must fix findings below are resolved.**

This is a repository-wide static/API/packaging review with targeted runtime reproductions, not a claim that every algorithm has been formally verified or that every line received a security review. No library code, package versions, release gates, Git tags, or registry state were changed. Only this report is intended as a tracked change.

The product has four functional modules (`db`, `compute`, `map`, `plot`), but a coordinated release comprises **six npm packages**, including `autk-core` and the `autk` umbrella. All six currently declare version `4.1.1`; that does not mean current main is identical to the published 4.1.1 artifacts.

## Executive summary

The existing engineering checks are strong: builds, types, unit/integration tests, plot browser tests, hardware compute checks, artifact validation, and isolated consumer tests all passed in this audit. Security auditing of the installed lockfile reported zero known vulnerabilities.

Nevertheless, green tests currently miss important public-release problems:

1. Built modules duplicate shared core runtime state: a custom CRS registered through core is rejected by the built map package.
2. The release machinery intentionally accepts only stable versions and cannot safely publish an RC under a separate tag.
3. No repository license file or package license metadata was found.
4. Workspace names are interpolated directly into SQL; an injected name executed additional statements in a disposable database.

Other concrete issues involve database resource ownership, raster nullability, failed plot updates, missing public type exports, deployment-specific asset loading, error contracts, and a Node worker invocation edge case.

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

### R1 — Shared core is bundled into dependent packages, splitting runtime registries

**Priority:** P1. **Confidence:** reproduced in built artifacts.

**Evidence:** `autk-map/vite.config.js` aliases core to sibling source and does not externalize it. The compute and plot configurations likewise alias core; the DB build externalizes DuckDB, not core. `autk-core/src/crs.ts:19–36` owns the registration state through its bundled Proj4 instance. `autk-map/src/api.ts:104–108` explicitly promises names registered through core's `registerCrs()`.

The following probe succeeded in core and failed in the built map:

```js
import { registerCrs, createCoordinateTransform } from './autk-core/dist/autk-core.js';
import { AutkMap } from './autk-map/dist/autk-map.js';
registerCrs('AUTARK:AUDIT_LOCAL', '+proj=utm +zone=18 +datum=WGS84 +units=m +no_defs');
createCoordinateTransform('EPSG:4326', 'AUTARK:AUDIT_LOCAL')([-74, 40.7]); // succeeds
new AutkMap({}, { crs: 'AUTARK:AUDIT_LOCAL', showUi: false });
// Unsupported workspace CRS. Validation fails before the dummy canvas is used.
```

**Impact:** consumers follow the documented API but different modules disagree about registered coordinate systems. This is not just bundle size or naming inconsistency. Workspace/source-alias tests and import-only consumer tests do not establish shared runtime identity.

**Required action:** establish one runtime ownership policy for core and its stateful dependencies. Normally externalize core in published module builds; separately decide/document the standalone UMD loading contract. Preserve correct declarations and test all supported entry formats rather than fixing only the gallery alias.

**Acceptance:** install the six tarballs outside the monorepo; register a custom CRS once through core/umbrella, then ingest data and initialize the map with it successfully. Include both named and PROJ/WKT paths. Verify the umbrella does not create another registry.

### R2 — Stable-only release automation cannot produce the requested RC safely

**Priority:** P1, explicit RC blocker. **Confidence:** confirmed in release code.

**Evidence:**

- `.github/scripts/prepare-release.mjs:8–9` rejects `semver.prerelease(version)`.
- `.github/scripts/release.mjs:27` rejects prerelease artifacts.
- `release.mjs:86–91` validates finalization against npm `latest`.
- `release.mjs:185` stages with `--tag=latest`.
- `release.mjs:133–142` creates stable GitHub Releases and marks them Latest; existing prereleases are rejected.
- `.doc/NPM-RELEASE.md` documents this stable-only policy.

**Impact:** changing versions by hand is insufficient. Bypassing the initial guard still leaves incorrect dist-tag/finalization behavior. A candidate must not replace the stable release that normal npm users install.

**Required action:** introduce a reviewed prerelease channel through preparation, artifact validation, preflight, staging, finalization, and GitHub Release creation. Keep existing authorization, integrity, provenance, six-package coordination, and approval requirements. Resolve the current stable-only Latest policy explicitly; do not silently weaken it.

**Acceptance:** dry-run/test `5.0.0-rc.1` end to end against mocked registry/GitHub responses; npm tag `next` (or another explicitly chosen prerelease tag), GitHub `prerelease: true`, and no promotion of stable `latest`/GitHub Latest. Promotion to 5.0.0 must require a separately authorized stable release.

### R3 — Public usage rights are unspecified in repository and npm metadata

**Priority:** release-policy blocker. **Confidence:** confirmed inventory; legal interpretation requires the owner.

**Evidence:** no root/package `LICENSE` or `LICENCE` file was found. None of the six package manifests has a `license` field. Their `files` lists contain `dist` and `README.md`, with no project license file available for automatic inclusion.

**Impact:** a public repository and downloadable package do not themselves establish an explicit reusable software license. This can block external institutional/company adoption even if the code works.

**Required action:** the maintainers must choose the license and copyright notice, add the actual license text and appropriate SPDX metadata, and inspect the packed tarballs. Review third-party code, bundled dependencies, and separately distributed data/imagery rights independently. Do not infer a project license from a dependency's license.

**Acceptance:** each of the six tarballs contains the intended license/notice and metadata, and documentation explains any separate asset/data obligations. This report is not legal advice.

### R4 — Workspace identifiers execute unintended SQL statements

**Priority:** P1, data-integrity/security boundary. **Confidence:** reproduced with the built Node DB.

**Evidence:** `autk-db/src/db.ts:217–246` interpolates `name` into both `CREATE SCHEMA ... ${name}` and `USE ${name}` without quoting or validation.

In a new disposable in-memory DB:

- `setWorkspace('release-candidate')` rejected with a SQL parser error despite the API taking an unrestricted string.
- `setWorkspace('audit_rc; CREATE TABLE audit_probe AS SELECT 1 AS n; --')` was accepted.
- Inspecting `information_schema.tables` through the connection found `audit_probe` in both `autk` and `audit_rc`.

**Impact:** names from a UI/configuration can execute statements and poison stored workspace state. This demonstration concerns the application's DuckDB instance, not a claim of remote server compromise or arbitrary operating-system execution. Other identifier-building paths still need a systematic inventory.

**Required action:** use a central identifier-quoting policy or a documented validated identifier grammar everywhere identifiers enter SQL. Values and identifiers require different treatment. Validation must occur before any state/SQL mutation; fixing only the initial CREATE is insufficient because the name is reused.

**Acceptance:** ordinary supported names work consistently; reserved words/hyphens are either safely quoted or rejected clearly; semicolons/quotes cannot run additional statements; registry state and active schema remain unchanged on failure. Extend coverage to output tables, layer names, workspace names, and column paths.

## Should fix before broad 5.0.0 exposure

### R5 — Database lifecycle has no public cleanup contract

**Evidence:** `AutkDb.init()` (`autk-db/src/db.ts:161–202`) creates a new engine and connection. `duckdb-browser.ts` creates a Worker. There is no `AutkDb.destroy()`, `dispose()`, or `close()` API. Tests such as `usecases/test/urbane-drilldown.test.ts:25–26` cast into private `conn` and separately terminate the engine. Calling `init()` again overwrites owned references without cleanup. Initialization errors also lack a wrapper-level rollback.

**Impact:** SPA route mounts, notebooks, retries, and repeated initialization have no supported way to release workers/connections. This differs materially from map/plot `destroy()`.

**Recommendation:** add an idempotent asynchronous lifecycle API, define repeated/concurrent init behavior, and clean up partially initialized resources. Do not add a meaningless destroy method to compute merely for naming symmetry: compute deliberately shares a device and cleans per-run buffers.

**Acceptance:** initialize/dispose repeatedly, dispose after failed spatial-extension initialization, and verify worker/connection counts do not accumulate. Tests must no longer depend on private members for routine cleanup.

### R6 — Raster export violates its declared geometry nullability

**Evidence:** `getRaster()` returns `FeatureCollection<null>` at `autk-db/src/db.ts:695`. `getLayer()` declares `Promise<FeatureCollection>` at line 719 and casts the raster return through `unknown` at line 730. In contrast, map's `LoadCollectionParams.collection` explicitly allows `Geometry | null` (`autk-map/src/api.ts:96–104`).

**Impact:** TypeScript consumers of `getLayer()` are told `feature.geometry` is non-null when compact rasters actually return null. A correctly typed consumer can therefore crash on `feature.geometry.type`.

**Recommendation:** expose truthful nullable/discriminated return types or overloads, then migrate downstream type guards. Keep the unified getLayer path and its raster extent semantics; removing raster support is not the fix.

**Acceptance:** a compile-time consumer must narrow raster/null geometries before accessing `.type`; map and compute ingestion types must match their actual supported data.

### R7 — Failed plot replacement mutates the previous usable state

**Evidence:** `autk-plot/src/plot-base-interactive.ts:193–205` replaces `_sourceFeatures`, clears selection/brush state, and only then calls `draw()`. Both that method and `plot.ts:153–158` advertise “Never throws.”

A browser probe selected feature 0 in a valid scatterplot and replaced the collection with data missing axis `x`. `updateCollection()` threw `attributes.axis[0] "x" does not exist`; selection became `[]`; a subsequent `draw()` threw again because the invalid data remained installed.

**Impact:** callers cannot treat a rejected update as leaving the old plot usable. The documentation also gives the wrong exception contract.

**Recommendation:** validate the replacement before committing data/interaction changes, or implement rollback. Document actual validation errors. Define success semantics for selection reset explicitly rather than retaining accidental behavior.

**Acceptance:** invalid replacement throws a useful error but preserves the old data, visible marks, selection, and ability to draw. Valid replacements follow a documented selection policy.

### R8 — Compute's public configuration types are not all name-importable

**Evidence:** `RenderViewSampling` and `RenderAggregation` are defined in `autk-compute/src/api.ts:35,91` and used by public configuration fields, but are not re-exported from `src/index.ts`. A package-name consumer importing those types produced **TS2305** for both names. The exports map blocks unsupported deep-import workarounds.

**Impact:** consumers cannot use obvious public type names to build reusable configuration helpers, while related options elsewhere are explicitly exported.

**Recommendation:** audit every named type appearing in an exported function/class signature and distinguish supported public configuration/result types from implementation-only structures. Export the intended public names through compute and umbrella subpaths. Cover them in the isolated type consumer tests.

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

### R11 — Node worker startup inherits an incompatible CLI module mode

**Evidence:** `autk-db/src/duckdb-node.ts:24–27` constructs a CommonJS `require(...)` worker using `new NodeWorker(stub, { eval: true })`. Under Node 26.13.0, initializing the built DB through `node --input-type=module` failed in the worker with `require is not defined in ES module scope`, leaving the top-level initialization await unsettled. The same initialization in an ordinary `.mjs` file succeeded.

**Impact:** import smoke tests pass, but an execution mode commonly used for ESM CLI examples cannot initialize the DB. This is an invocation-specific limitation, not evidence that all Node support is broken.

**Recommendation:** make worker module mode/exec arguments explicit and make startup errors reliably reject `init()`. Add actual DB initialization to Node consumer tests rather than checking only constructor importability.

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

## RC01 proposal and acceptance gates

Use **`5.0.0-rc.1`** as the npm version and **RC01** as the human-readable label. `5.0.0-rc.01` is invalid SemVer because a numeric prerelease identifier cannot have a leading zero.

1. **Resolve release blockers:** R1–R4, plus explicit decisions/owners for R5–R11. Prefer fixing the DB lifecycle, nullability, and plot rollback issues before broad candidate testing.
2. **Freeze public contracts:** shared terminology, stable exports, environment support, error/state guarantees, lifecycle, and migration examples. Record breaking changes in `.doc/RELEASE-5.0.0-rc.1.md` and the eventual stable release notes.
3. **Implement the prerelease lane:** all six versions/internal references exactly `5.0.0-rc.1`; a non-latest npm tag; a GitHub prerelease using the umbrella tag; retain provenance, manual approval, integrity checks, and verified artifact reuse. Keep release authorization disabled until explicitly approved.
4. **Extend consumer regressions:** custom CRS across package boundaries; nullable raster typing; exported option types; actual Node DB startup/cleanup; rejected-update rollback; non-local browser assets; CommonJS/ESM promises matching supported formats.
5. **Verify the exact candidate from a clean environment:** CI-pinned tool versions, clean install, lint/types/build, full Vitest, full plot browser suite, compute and relevant map GPU fixtures, all six packed tarballs, and isolated consumers with no aliases or workspace links.
6. **Manually exercise representative applications:** installation through umbrella and independent packages, cold-start gallery, CSV import, linked selections, imagery/terrain, raster data, and Urbane baseline/proposal comparisons. Test rejected operations, reload/disposal, and constrained network/CSP conditions as well as happy paths.
7. **Publish only after explicit authorization:** stage/approve the exact verified tarballs; verify all six registry versions, prerelease tag, Git tags, integrity, provenance, and GitHub prerelease status. Do not move stable `latest`.
8. **Collect RC feedback before stable:** resolve blockers, document known limitations, and issue a new immutable candidate version for changed artifacts. Only a separately verified/authorized 5.0.0 may be promoted as stable/Latest.

## Scope limits and retained evidence

Audit logs/probes were saved locally under `/tmp/autark-5-audit-*` and ignored `.cache/audit-*` files. They are not release artifacts or permanent evidence archives; the relevant reproductions/results are recorded above. The npm tarballs were built locally at the audited SHA; no registry release was created.

Not performed: external-client inventory, a complete third-party license/SBOM review, every browser/OS/GPU combination, end-to-end OIDC staging/finalization against live services, every map GPU fixture, or a full visual review of every gallery. Published API exports were reviewed directly; a complete semantic compatibility proof of all source changes was not produced. Those limits should remain explicit when deciding whether to announce the release.
