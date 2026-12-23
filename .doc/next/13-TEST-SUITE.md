# 13. What should run when Autark changes?

Audit of December 22, 2026 · [Current execution](13-TEST-EXECUTION.md) · [CI timings](13-ci-timings.csv) · [Test inventory](13-test-inventory.csv) · [Source coverage](13-source-coverage.csv) · [Benchmark plan](08-BENCHMARKS.md)

[Measurements](#what-i-measured) · [Quality](#quality-by-area) · [Redundancy](#redundancy-and-maintainability) · [Selection rules](#proposed-triggers) · [Schedule](#when-to-run-what) · [Rollout](#rollout-and-success-criteria)

## Unified implementation plan

The phase results describe the current implementation. The audit starting at [Recommendation](#recommendation) and its CSV files preserve the original baseline. Use the [testing guide](../../test/README.md) for current commands and conventions.

| Phase | Scope | Completion check |
| --- | --- | --- |
| 1. Testing foundation | Repair runners, classify tests, consolidate fixtures, separate large data and benchmarks, report Node and browser coverage | All correctness groups run locally, the fast group preserves regular cases, and failures remain visible |
| 2. Module revision | Review Core, DB, Compute, Map, Plot, UI and the umbrella package in order | Map public behavior to independent assertions, remove redundant checks and compare coverage and cost for each module |
| 3. Integration and applications | Review contracts between modules, application workflows, gallery examples and installed packages | Each boundary has an owning test with a meaningful failure condition |
| 4. Modular execution | Derive affected checks, build prerequisites and consumers from Git and the project graph | Compare selection against full runs and investigate every missed failure |
| 5. CI and releases | Enable affected PR verification, scheduled broad checks and exhaustive release verification | Prove that a partial run cannot authorize publication |

Phase 1 preserved the original GitHub verification jobs until phase 5. The default Node run now includes the tutorial and the tests for the selection rules. The focused commands are opt-in. The audit below explains the evidence behind this sequence.

### Phase 1.1 · Two test frameworks

The original Plot and application suites imported Vitest syntax, but a local browser harness registered and ran the cases. Compute used a separate GPU entry point that combined many checks into one result. This made it hard to tell what a green Vitest run covered. The tutorial had its own Node and browser commands as well.

The [workspace folder structure](../../test/README.md#add-a-test) now makes the execution environment explicit. Each file belongs to one group. The [catalog](../../test/catalog.mjs) derives that group from the path and validates the suffix. Use `npm run test:inventory` for current paths. The CSV inventory below retains the original paths for comparison.

| Environment | Responsibilities | Files | Passed | Skipped |
| --- | --- | ---: | ---: | ---: |
| [Vitest Node](../../vitest.config.mjs) | Unit, integration and large data fixtures | 206 | 2,376 | 0 |
| [Vitest Browser](../../vitest.browser.config.mjs) | DOM, application integration, WebGPU and rendering in Chrome | 122 | 784 | 0 |
| [Playwright UI](../../autk-ui/playwright.config.ts) | Behavior, accessibility and visual comparisons | 6 | 132 | 0 |
| [Playwright end-to-end](../../test/playwright.config.ts) | Gallery lessons, interactive workspaces and the tutorial | 3 | 27 | 0 |

The two Playwright configurations use the same framework. Vitest Browser uses Playwright as its browser provider. It registers and reports the tests itself. The 13 benchmarks remain separate from the 337 correctness files.

The table combines the latest fast, browser and GPU results with the unchanged large and end-to-end cases from the previous full run. The fast group passed 2,346 cases in 21.7 seconds locally with built dependencies. It leaves out 30 expensive Node cases, all browser work and all benchmarks. Phase 4 added Git selection.

### Removing optional skips

The [terrain shader suite](../../autk-map/test/vitest/browser/rendering/terrain-shader.webgpu.ts) runs three independent cases in Chrome. It compares heights and normals with CPU values, verifies interpolation across resolution changes and compares the two GPU edges of adjacent patches. This preserves the stricter numerical tolerances from Node and removes the optional Dawn dependency.

The [forced-color test](../../autk-ui/test/playwright/accessibility/components.spec.ts) checks the media query, native appearance, checked state and focus outline in Chromium, Firefox and WebKit. The Playwright configuration collects pixel comparisons only in macOS Chromium. A skip in a selected group now fails the grouped command.

The previous full coverage run took about 8 minutes 47 seconds locally, including a cold Manhattan walkthrough and full city imports. Some jobs overlapped with a separate build verification.

A source-by-source comparison initially found two missing lines in the long-trip lesson. Playwright stopped measuring before page disposal. The updated lesson test dispatches `pagehide` and checks that the chart is removed. After rerunning that lesson and including its counters, the combined report matched every covered line in the phase 1 baseline across 595 files. This preserves the observed coverage. It does not prove that every assertion is sufficient.

### Phase 1 coverage baseline

The first combined report includes all 595 source files, including unexecuted code. Browser results add 12,571 covered lines to the original Node measurements. This is mostly a change in what we can observe. The gap does not represent 12,571 lines of new tests.

| Area | Node | Browser | Combined |
| --- | ---: | ---: | ---: |
| Core | 65.4% | 74.4% | 89.9% |
| DB | 93.4% | 0.0% | 93.4% |
| Compute | 45.4% | 91.7% | 95.1% |
| Map | 75.1% | 76.7% | 92.8% |
| Plot | 18.5% | 97.0% | 97.1% |
| UI | 52.0% | 82.9% | 94.5% |
| Umbrella | 0.0% | 0.0% | 0.0% |
| Applications | 31.6% | 50.4% | 65.9% |
| Gallery | 1.0% | 35.5% | 36.2% |
| **All measured TypeScript** | **47.1%** | **63.6%** | **81.9%** |

The union covers 29,629 of 36,187 executable lines. Chromium only contributes counters that map back to individual source files. The DB code in bundled browser imports and umbrella package consumers do not receive source credit in this report. A GPU check can exercise the TypeScript code that submits work without proving the correctness of the shader or its numerical result.

The raster legend, Compute gallery and mobile picker checks passed with the new runner. The gallery checks the index and 17 lessons individually. The full run also showed that the Niterói road selection test took 101 seconds under coverage. It now runs in the large group alongside the three expensive Node files. See [the guide](../../test/README.md) for group boundaries and the generated reports.

### Phase 2 · Core

The [test ownership rule](../../test/README.md#test-ownership) asks whether a module can detect a broken public contract when none of its consumers run. The combined phase 1 report showed 89.9% line coverage for Core. Running only Core's own tests initially covered 65.4%. That difference motivated a review of the assertions behind the numbers.

| Core tests alone | Before | After |
| --- | ---: | ---: |
| Test files | 21 | 26 |
| Passing cases | 222 | 273 |
| Test file lines | 2,507 | 2,955 |
| Source lines | 65.35% | 93.59% |
| Branches | 67.60% | 84.70% |
| Functions | 70.06% | 96.39% |
| Vitest duration with coverage | 599 ms | 765 ms |

Both runs used Node and V8 coverage over all Core TypeScript sources. The durations are single local observations and can vary. Of the 51 additional cases in Core, 19 moved from Map and 32 were added. No cases were skipped.

| Public behavior | What the tests verify |
| --- | --- |
| [Projections](../../autk-core/test/vitest/node/unit/crs-projection.test.ts) and [terrain](../../autk-core/test/vitest/node/unit/terrain-surface.test.ts) | Reference coordinates, bounds order, coastline and hole preservation, and invalid spacing. The two files moved from Map. Shader checks stayed in Map. |
| [Geometry](../../autk-core/test/vitest/node/unit/geojson-analysis.test.ts) and [buildings](../../autk-core/test/vitest/node/unit/triangulator-buildings.test.ts) | Hand-calculated centroids, connected features, roof heights and projected areas. |
| [Colors](../../autk-core/test/vitest/node/unit/colormap-colors.test.ts) and [opacity](../../autk-core/test/vitest/node/unit/transfer-function.test.ts) | Numeric and categorical domains, interpolation, gamma, clamping and constant ranges. |
| [Camera](../../autk-core/test/vitest/node/unit/camera-state.test.ts) and [events](../../autk-core/test/vitest/node/unit/event-emitter.test.ts) | Viewport and depth mapping, synchronous delivery, listener removal and error propagation. |

Two regression tests exposed defects. The layer type guard rejected `background` even though Core listed it as a supported type. The guard now reads that list directly. A numeric color scale discarded numeric strings, so `['10', ' 2 ', '-3']` produced a domain of `[0, 0]`. Core now converts finite numeric strings and returns `[-3, 10]`.

The remaining 181 uncovered lines include internal geometry helpers. Line coverage alone cannot establish that every public behavior has a sufficient assertion.

### Phase 2 · DB

The original DB suite imported Map and Compute to check vector loading. A failure in either renderer could prevent the DB tests from loading. [DB now checks its own output](../../autk-db/test/vitest/node/integration/vector-loading.test.ts), including projected coordinates, geometry families, null rows and stable feature IDs. The [interoperability suite](../../test/vitest/node/integration/vector-loading.test.ts) verifies what the two renderers do with those exports. Map owns the [building height conversion](../../autk-map/test/vitest/node/unit/vector-input.test.ts).

| DB tests alone | Before | Revised fast | Revised full |
| --- | ---: | ---: | ---: |
| Files | 35 | 38 | 41 |
| Passing cases | 448 | 462 | 467 |
| Source lines | 93.17% | 94.95% | 94.95% |
| Branches | 85.81% | 87.05% | 87.80% |
| Functions | 95.84% | 97.44% | 97.44% |
| Vitest duration with coverage | 15.13 s | 9.44 s | 18.06 s |

All three measurements used Node and V8 coverage for DB sources only. Each duration is a single local observation. The full run took longer than the baseline. The main saving for routine work comes from excluding five city cases. No cases were skipped. The revised full suite has 76 unit tests, 386 regular integration tests and five large cases. DB test files grew from 6,023 to 6,068 lines, excluding fixtures and cross-module tests. Eighteen files now share [database setup and teardown](../../autk-db/test/fixtures/database.ts).

**Why keep both runs?** The fast suite reached the same 3,089 executable lines as the complete DB suite, verified file by file. The large cases exercised 20 additional branches involving real boundary data, coastline processing, building ownership and PBF extraction. They also check specific buildings, clipping and layer contents that line counts cannot describe. Run them when reviewing those changes and before a release.

| Contract | Evidence |
| --- | --- |
| CSV and JSON | [Shared import cases](../../autk-db/test/vitest/node/integration/tabular-import.test.ts) check simple and multipart WKT, mixed-family rollback, coordinate order and HTTP errors. [Resource tests](../../autk-db/test/vitest/node/unit/db-lifecycle-ownership.test.ts) reproduced a temporary file leak in both loaders. They now register the input with DuckDB only after validating the geometry columns and constructing the query. |
| Raster and workspace ownership | A [2 × 2 GeoTIFF](../../autk-db/test/vitest/node/integration/get-layer-geotiff.test.ts) checks projected bounds against the spherical Mercator equations, south-to-north sample order, metadata isolation, removal and failed replacement. |
| Offline OSM | Small fixtures check [dense node tags](../../autk-db/test/vitest/node/unit/osm-pbf-parser.test.ts), [reversed lake segments and holes](../../autk-db/test/vitest/node/integration/load-osm-bbox.test.ts) and [untagged road members](../../autk-db/test/vitest/node/integration/building-import-pipeline.test.ts). The large group preserves [Manhattan building and source parity](../../autk-db/test/vitest/node/large/lower-manhattan.test.ts), [query areas](../../autk-db/test/vitest/node/large/lower-manhattan-areas.test.ts) and [Monaco layers](../../autk-db/test/vitest/node/large/monaco.test.ts). |
| Remote acquisition and selection | [Overpass](../../autk-db/test/vitest/node/unit/overpass-retry.test.ts) checks status polling with simulated time and mocked responses. [Region predicates](../../autk-db/test/vitest/node/unit/region-predicate.test.ts) distinguish self-contact from disjoint collinear edges. |

Use the [focused commands](../../test/README.md#run-tests) to reproduce each group. Browser worker startup and live service availability are outside these Node measurements.

### Phase 2 · Compute

The main gap was failure detection. A single green browser case used to represent all the numerical comparisons. A hardcoded list of built-ins in a Node test could also fall behind the actual registry. Each of the 16 algorithms now has a [named numerical comparison](../../autk-compute/test/vitest/browser/webgpu/algorithms/reference.webgpu.ts). A separate assertion compares the names against the live registry, so adding an algorithm without a reference fails the suite. Node checks registration and validation once for each exposed definition.

| Compute tests alone | Before | After |
| --- | ---: | ---: |
| Node files / passing cases | 21 / 274 | 24 / 278 |
| Chrome files / passing cases | 17 / 17 | 19 / 39 |
| Node lines / branches | 45.38% / 39.89% | 47.09% / 41.81% |
| Chrome lines / branches | 91.71% / 85.36% | 93.59% / 86.62% |
| Distinct source lines across both | 3,491 / 3,671 (95.1%) | 3,574 / 3,671 (97.4%) |
| Vitest duration with V8 coverage, Node / Chrome | 0.86 s / 5.90 s | 1.15 s / 6.51 s |

These timings are individual local runs. Splitting grouped cases changes the count even when the assertions stay the same. The combined row counts each TypeScript line once. V8 cannot measure WGSL coverage. The remaining 97 lines include rendering fallbacks and exceptional paths in the GPU runtime. TypeScript now checks the entire Compute test tree, including benchmarks. The previous file list missed 13 diagnostics.

| Contract | What catches a regression |
| --- | --- |
| Device availability | [Device tests](../../autk-compute/test/vitest/node/unit/workspace/runtime/device-manager.test.ts) reproduced a rejected promise cached after an early failure. The runtime now caches the pending request before acquisition starts. Concurrent callers share it and later calls can recover from failure or device loss. |
| Numerical behavior | Both [Python references](../../test/README.md#compute-numerical-references) reproduced within 1e-12 absolute or relative tolerance. In Chrome, classes, cluster membership and graph results matched exactly. The largest absolute error for logistic probabilities was 2.28e-6 or less. K-means inertia differed by 4.14e-6 or less. These results describe the fixed fixtures only. |
| GPU composition | [Resident results](../../autk-compute/test/vitest/browser/webgpu/algorithms/resident.webgpu.ts) check which data crosses to the CPU. A correct prediction could still transfer every intermediate matrix. [Custom WGSL](../../autk-compute/test/vitest/browser/webgpu/pipelines/gpgpu/gpgpu.webgpu.ts) checks per-feature series and matrices. |
| Visibility and time | [Directional scenes](../../autk-compute/test/vitest/browser/webgpu/pipelines/render/directional.webgpu.ts) check known occlusion, receiver order, batching, normals, cancellation and reuse. [Run reduction](../../autk-compute/test/vitest/browser/webgpu/pipelines/gpgpu/reduce-runs.webgpu.ts) checks repeated slices across a packed word boundary and an explicit interval break. |

The [Map comparison](../../test/vitest/node/integration/render-layer-parity.test.ts) and [gallery inputs](../../gallery/test/vitest/browser/integration/compute-inputs.webgpu.ts) now run separately. The Compute correctness tests can run without those consumers. Two optional performance benchmarks still use gallery data. Without coverage, the focused Compute browser group passed 39 cases in 3.75 s. The complete WebGPU group, including those 39, passed 68 cases in 24.00 s with zero skips. Use the [focused commands](../../test/README.md#run-tests) during development.

### Phase 2 · Map

The original Map tests already exercised most source lines. The biggest gaps were in what ran automatically and how precisely a failure could be located. Two WebGPU regressions required opening HTML pages manually. One 641-line test combined drawing, picking, terrain, interaction and Plot. A broken Plot import could prevent all those Map checks from starting.

| Map tests alone | Before | After |
| --- | ---: | ---: |
| Node files / passing cases | 53 / 819 | 53 / 822 |
| Chrome files / passing cases | 12 / 14 | 16 / 37 |
| Node lines / branches | 75.11% / 69.75% | 75.42% / 70.20% |
| Chrome lines / branches | 76.68% / 59.31% | 81.16% / 64.08% |
| Distinct source lines across both | 6,277 / 6,764 (92.8%) | 6,364 / 6,764 (94.1%) |
| Vitest duration with V8 coverage, Node / Chrome | 2.88 s / 7.36 s | 2.84 s / 8.10 s |

The [render order tests](../../autk-map/test/vitest/browser/rendering/render-order.webgpu.ts) now report nine independent scenarios. A [shared scene](../../autk-map/test/fixtures/map-scene.ts) gives each case its own map, GPU validation scope and teardown. Map checks selection across missing geometry. The [separate Map–Plot integration](../../test/vitest/browser/integration/map-plot.webgpu.ts) checks that reordered rows exchange the correct session IDs in both directions. The increase in reported cases includes splitting existing assertions.

| Contract | How the test finds a defect |
| --- | --- |
| Visibility and depth | [Overlapping polygons and roofs](../../autk-map/test/vitest/browser/rendering/picking-overlap.webgpu.ts) exercise production pipelines. Each case reads the winning ID after hiding, clearing and restoring features. [Render sizing](../../autk-map/test/vitest/browser/rendering/render-sizing.webgpu.ts) checks road defaults, width overrides, sprite radius and numerical WGSL join expansion. These checks replace the manual pages. |
| Projected coordinates | [Camera and picking](../../autk-map/test/vitest/browser/rendering/projected-picking.webgpu.ts) use analytic Web Mercator coordinates and UTM false origins in both hemispheres. The test projects a geographic point into a scaled canvas, checks the inverse and reads the corresponding GPU pixel under perspective and orthographic projection. |
| Terrain | [Known slopes](../../autk-map/test/vitest/node/unit/height-source.test.ts) give independent ray intersections and distance limits. [Streamed terrain](../../autk-map/test/vitest/browser/rendering/terrain-tiles.webgpu.ts) reports each CRS and device pixel ratio separately. |
| Interaction and lifecycle | [Public controls](../../autk-map/test/vitest/browser/rendering/controls.webgpu.ts) exercise visibility, legend selection, subscription disposal, undo, flow deletion and drag cancellation. [Renderer recovery](../../autk-map/test/vitest/node/unit/map-lifecycle-races.test.ts) checks two maps sharing a request when the adapter is initially unavailable. |

The [focused groups](../../test/README.md#run-tests) separate four DOM and Canvas 2D checks (2.69 s) from 33 Map WebGPU cases (4.14 s). The repository WebGPU run passed all 88 cases in 22.46 s, including Map and Map–Plot. These local timings exclude coverage. TypeScript now checks all Map tests. Declaration generation remains restricted to package sources.

Node and browser assertions overlap deliberately where a correct CPU result could still produce incorrect pixels. V8 counts executable TypeScript lines once across runs. It cannot measure WGSL branches or guarantee visual correctness. Of 400 uncovered lines, the largest groups are in the map controller, terrain render path and renderer. These measurements cover Chrome on one machine. Cross-device GPU behavior and installed-package compatibility require separate checks.

### Phase 2 · Plot

Plot already reached 95% of its source lines in isolation. The main risk was a test that could pass when the drawing was wrong. The line and area comparisons took expected positions and axis labels for monthly averages from the drawing under test. Some histogram checks had a similar dependency.

| Plot tests alone | Before | After |
| --- | ---: | ---: |
| Node files / passing cases | 4 / 155 | 6 / 185 |
| Chrome files / passing cases | 42 / 449 | 42 / 433 |
| Node lines / branches | 18.46% / 10.60% | 26.97% / 15.53% |
| Chrome lines / branches | 95.22% / 83.24% | 96.52% / 83.71% |
| Distinct source lines across both | 4,108 / 4,311 (95.29%) | 4,125 / 4,263 (96.76%) |
| Vitest duration with V8 coverage, Node / Chrome | 1.47 s / 10.40 s | 1.39 s / 9.45 s |

The [brush regression](../../autk-plot/test/vitest/browser/dom/brush-phase.browser.ts) reproduced a false selection. A drag across a gap selected three paths when only two crossed the brush. [Plot](../../autk-plot/src/plot-base-interactive.ts) now tests drawn segments, starts a new subpath at each SVG move and restores the current point after closing a path. Simplifying that parser reduced the number of executable lines, which explains part of the coverage increase.

| Contract | How the test finds a defect |
| --- | --- |
| Aggregation and drawing | [Monthly means](../../autk-plot/test/vitest/browser/dom/catalog-identity-partition.browser.ts) use unequal event counts. Two means of 6 become 3 and 10 after selection. The test checks those positions on a fixed axis. [Historical comparisons](../../autk-plot/test/vitest/browser/dom/native-snapshot.browser.ts) derive averages, histogram edges and bar positions from the inputs. The recorded JSON files are unchanged. |
| Transform registration and provenance | [All 12 presets](../../autk-plot/test/vitest/node/unit/builtin-transforms.test.ts) have separately reported cases. The typed input table requires a case when the preset union grows. [Inverse relations](../../autk-plot/test/vitest/node/unit/provenance.test.ts) trace output rows to source IDs without mounting a chart. |
| External plots | [Drawing contract tests](../../autk-plot/test/vitest/browser/dom/contracts.browser.ts) compare a working subset renderer with one that drops selected parts. The latter must report invariant 6. |

[One local fixture](../../test/README.md#plot-baselines) replaces imports from two application datasets. The [brush fixture](../../autk-plot/test/fixtures/scatter-brush.ts) shares pointer simulation and cleanup. TypeScript now checks Plot tests and declaration generation includes only package sources.

The [focused groups](../../test/README.md#run-tests) passed 185 Node cases in 0.94 s and 433 Chrome cases in 3.49 s without coverage. The increase in case count includes splitting existing assertions. The [Plot–UI](../../test/vitest/browser/integration/plot-ui.browser.ts) and [Map–Plot](../../test/vitest/browser/integration/map-plot.webgpu.ts) tests also passed separately. No tests were skipped. Timings are local observations.

The remaining 138 uncovered lines include custom highlight rules, interaction fallbacks and provenance validation. SVG comparisons check geometry and events in Chrome. They do not measure cross-browser pixel fidelity.

### Phase 2 · UI

Three Node suites implemented their own versions of DOM elements. Those substitutes accepted hand-written event targets, synthetic validity and focus flags. They could pass even when a native input, label or keyboard event behaved differently. The revised tests use the browser's own controls. Node keeps the state, validation and package checks.

| UI tests alone | Before | After |
| --- | ---: | ---: |
| Node files / passing cases | 11 / 58 | 10 / 58 |
| Vitest Browser files / passing cases | 0 / 0 | 6 / 30 |
| Playwright cases in Chromium on macOS | 48 | 49 |
| Lines reached in Node | 1,369 | 497 |
| Lines reached in the browser | 2,184 | 2,367 |
| Distinct source lines across environments | 2,489 / 2,635 (94.46%) | 2,578 / 2,635 (97.84%) |
| Duration with coverage, Node / Vitest Browser / Playwright Chromium | 0.67 s / — / 6.7 s | 0.94 s / 1.85 s / 6.8 s |

Both measurements exclude the two Gallery cases. The lower Node count for lines reflects moving DOM work to Chrome. Comparing the two reports by file and line showed 89 additional lines reached and no previously covered line lost. Eight component cases previously lived under use cases. Moving them accounts for some of the increase. The new browser group costs an additional Vitest startup when run on its own.

| Contract | How the test finds a defect |
| --- | --- |
| Component catalog | [Node](../../autk-ui/test/vitest/node/integration/component-contracts.test.ts) checks each public component has one documented contract. [Browser fixtures](../../autk-ui/test/playwright/fixtures.ts) record successful factory calls. The [accessibility suite](../../autk-ui/test/playwright/accessibility/components.spec.ts) verifies those calls against the table and runs axe at desktop and phone widths. A mention in a source file can no longer satisfy the test. |
| Layout and interaction | [Workspace checks](../../autk-ui/test/vitest/browser/dom/workspace.browser.ts) follow the same controller across a move, reject invalid restores atomically and verify cleanup. [Cross-browser checks](../../autk-ui/test/playwright/behavior/contracts.spec.ts) exercise keyboard reset, double-click reset, cancellation during a drag and focus wrapping in a dialog. |
| Ownership | [UI](../../autk-ui/test/vitest/node/unit/camera-param.test.ts) validates legacy and versioned camera links. [Shadows](../../usecases/test/vitest/node/unit/shadows/scenario-chips-and-camera.test.ts) checks whether the camera changes. [Gallery](../../gallery/test/vitest/node/integration/ui-examples.test.ts) compiles its examples against the built packages. |
| Type and package boundaries | The old negative type test only checked that two functions existed at runtime. TypeScript now compiles [the invalid calls](../../autk-ui/test/fixtures/control-types.ts) and all UI tests. [Declaration generation](../../autk-ui/tsconfig.build.json) includes only library sources. A [consumer check](../../autk-ui/test/vitest/node/integration/types.test.ts) verifies the root without DOM types and checks for leaked test declarations. |

The [focused commands](../../test/README.md#run-tests) passed 58 Node cases in 0.80 s, 30 direct browser cases in 1.06 s and 135 Playwright executions in 25.6 s without coverage. Playwright ran 43 cases per engine plus six visual cases in macOS Chromium. These timings are local. The CI browser command now runs both browser groups. No tests were skipped.

WebKit initially reported the inspector's resting color during a hover check. The test now waits for mobile mode, fonts and actual hover before checking the same color. Two subsequent three-engine runs passed with the 11 reference images unchanged. Automated checks do not establish screen reader usability, physical touch behavior or pixel fidelity across engines. The 57 uncovered TypeScript lines include overlay options, layout fallbacks and composition cleanup.

### Phase 2 · Autk

All 59 fast cases previously under `autk/test` passed while reaching **0 of 99** executable source lines. They tested the monorepo's build and release process. Another 27 cases exercised package validation. These checks now live under the repository's [integration](../../test/vitest/node/integration/) and [large](../../test/vitest/node/large/) groups. The umbrella package owns two Node cases and six Chrome cases.

| Contract | Independent check |
| --- | --- |
| Public exports | A [native Node fixture](../../autk/test/fixtures/exports.mjs) compares all six namespaces and subpaths to the standalone modules, including object identity across ESM and CommonJS. It checked 203 runtime exports in this build. It also loads all three map adapters without a DOM. The installed consumer runs the same fixture against the tarballs. |
| Usage examples | [TypeScript](../../autk/test/vitest/node/integration/readme.test.ts) compiles both examples from the [README](../../autk/README.md). The original example requested classes from the root, which exports namespaces. The corrected example uses module subpaths. The linked views use three in-memory stops. |
| Map adapters | [Chrome tests](../../autk/test/vitest/browser/dom/map-ui.browser.ts) independently drive layer commands, legend changes, selection state and disposal. Reordering layers used to blur the active control. Both the native move and the fallback now preserve keyboard focus. A separate [WebGPU case](../../test/vitest/browser/integration/map-controls.webgpu.ts) verifies synchronization with native controls on a real map. |

The isolated Chrome run reached 106/106 executable lines, 43/43 branches and 26/26 functions in 1.16 s with V8 coverage. All executable lines belong to the adapters. Pure re-exports have no executable lines in this report, so coverage alone cannot establish API compatibility. The Node checks passed in 1.43 s with coverage. Neither group requires an application.

The [validator](../../.github/scripts/package-checks.mjs) accepts a file listing. The CLI supplies the actual npm listing. The [27 focused cases](../../test/vitest/node/integration/package-rules.test.ts) use local fixtures. [Two CLI cases](../../test/vitest/node/large/package-validation.test.ts) exercise real packing, including an export that exists on disk but is missing from the package. The combined local run took **1.92 s for 29 cases**, down from 14.17 s for 27 cases. These timings exclude project builds and consumer installs.

The new check for test artifacts caught nested declarations in local build output while older development watchers were writing to it. A clean build in a separate directory passed validation for all seven packages. The local npm consumer checks passed for nested installs, TypeScript resolution, shared runtime state, DB startup, Vite and browser scripts. The minimum-Node pnpm job was outside this run.

### Phase 2 summary

Each row uses the module's own tests and the environments listed in its section. The measurements came from separate focused runs. They exclude downstream application coverage and cannot be added to estimate total suite time.

| Module | Executable lines reached before | After |
| --- | ---: | ---: |
| Core | 65.35% | 93.59% |
| DB | 93.17% | 94.95% |
| Compute | 95.1% | 97.4% |
| Map | 92.8% | 94.1% |
| Plot | 95.29% | 96.76% |
| UI | 94.46% | 97.84% |
| Autk adapters | 0% | 100% |

### Phase 3 · Integration and applications

The [DB to Compute to Map and Plot check](../../test/vitest/browser/integration/db-compute-views.webgpu.ts) uses three records to catch identity errors after sorting and filtering. Application tests use public package exports. Standalone SQL comparisons run their own DuckDB fixtures. The Chicago workflow shares one import across related assertions. Niterói runs independently. The tutorial browser suite now exercises the static build, which exposed two missing logos.

### Phase 4 · Git selection

The [planner](../../test/impact.mjs) selects test files, builds and relevant consumers. Its [tests](../../test/vitest/node/unit/impact.test.mjs) cover moves, deletions, untracked files, shared assets and missing history. Replaying 50 historical diffs against the current inventory produced 11 partial selections, three empty documentation selections and 36 complete selections. This measures scope only. Comparing actual failure detection and timings requires paired runs on the same revisions.

### Phase 5 · CI and releases

The [execution policy](13-TEST-EXECUTION.md) describes the implemented workflow. Main retains all Node, UI and installed-package checks alongside affected tests. Weekly and manual verification provide a broad comparison. The [release policy tests](../../test/vitest/node/integration/ci-policy.test.mjs) reject missing or skipped steps and mismatched attempts. The sections below preserve the earlier audit and rollout proposals.

## Recommendation

**Keep most of the tests. Change when they run.** Start with a small set of explicit rules for the monorepo. For a change inside one library, run that library's fast tests, the relevant browser or GPU checks and the contracts its consumers rely on. Broaden the selection when shared code, assets, configuration or public APIs change.

Reserve the **exhaustive release matrix** for a release candidate. Run a broad integration check on a schedule when the code has changed, so an incomplete selection rule cannot hide a broken workflow until release day. Keep local commits fast. The current [CI workflow](../../.github/workflows/ci.yml) runs on pull requests targeting main and pushes to main, not on each local commit.

### What convinced me

- **The number of tests is a poor predictor of cost.** Three files contain 30 of 2,364 Vitest cases and account for 53.7% of summed local case durations. Map has 838 cases and its Vitest suite alone finished in 2.02 seconds. Two single-city imports each took about 40 seconds inside the full suite.
- **The default gate misses important behavior.** Plot has 449 Chrome checks outside CI. The 290 application browser checks and the Compute WebGPU runner are separate too. A successful default run cannot establish that these work.
- **Some overlap is valuable.** Real DuckDB, browser layout, GPU numerical results and installed-package consumers observe different failures. Deleting one because it exercises the same function as another would reduce confidence.
- **Selection by file imports alone lost relevant tests in this checkout.** A Core CRS change selected eight Core files and zero DB or Map files. A UI token change selected nothing.

The highest-value first change is to separate full city data imports and package validation from the routine edit cycle, while retaining explicit triggers for each. The second is to bring affected browser and GPU tests into the PR decision.

## What I measured

The local snapshot was `main` at `1dae4f9a` plus the pending CRS and UI CI changes. It included the fixed date screenshot fixture. The historical GitHub run used the committed version. Numbers from those two revisions are labeled separately. No tracked tests, implementation code or workflows were modified for this audit.

### How long GitHub actually takes

I inspected the 20 most recent [CI runs](https://github.com/urban-toolkit/autark/actions/workflows/ci.yml) at the time of the audit, December 15–22. Fourteen succeeded, three failed and three were canceled. These are outcomes, not a flakiness rate. For successful runs the median creation-to-completion time was **11m 32s**, the median job execution time **10m 49s**, and the median delay before the job started **6s**. The longest start delay among those successes was **41m 34s**. These are separate medians. The delay includes scheduling and provisioning. The [timing data](13-ci-timings.csv) links to each job. Blank step durations indicate no completed or failed step under that name.

| Step | Median successful job step | Sample |
| --- | ---: | ---: |
| Build, Vitest and type checking | 398 s | 14 |
| Isolated npm consumers with Vite browser deployment | 108 s | 10 |
| Strict pnpm consumers on minimum Node | 54.5 s | 14 |
| Lint | 15.5 s | 14 |
| Package validation | 9 s | 14 |
| Packing | 9 s | 14 |

The workflow evolved over this sample. Four older runs used a different npm consumer step. None of the 14 successful runs had the new UI step. Do not sum this table into a forecast.

In the [reported failure](https://github.com/urban-toolkit/autark/actions/runs/51172891510/job/158047107779) the job started **603 s** after creation and ran for **429 s**. Build, Vitest and types took 306 s, including 271.18 s of Vitest. UI installation and checks took 77 s. The package checks never ran. A date screenshot mismatch appeared after 129 UI passes and two skips. Faster tests alone cannot recover a ten-minute queue. Running cheap, independent checks earlier would have surfaced that failure sooner.

| Slow file | Local result | GitHub job | What it protects |
| --- | ---: | ---: | --- |
| [Niterói](../../usecases/test/vitest/node/large/niteroi-pbf.test.ts) and [Chicago](../../usecases/test/vitest/node/large/chicago-pbf.test.ts) imports | 41.8 s | 171.5 s | Offline PBF loading, geometry, coastlines, raster integration |
| [Manhattan import](../../usecases/test/vitest/node/large/urbane/urbane-pbf.test.ts) | 42.2 s | 73.4 s | Borough clipping, land and water probes, actual application data |
| [Package validation](../../test/vitest/node/large/package-validation.test.ts) | 22.3 s | 25.1 s | Rejected package layouts, dependencies and declaration errors |
| [Building import pipeline](../../autk-db/test/vitest/node/integration/building-import-pipeline.test.ts) | 16.6 s | 22.2 s | Geometry, tags, relation processing and cleanup on failure |

Files run concurrently. Adding their durations would overstate wall time. The local Niterói case alone took 38.8 s and Chicago took 3.0 s. They have different owners and should be selectable separately.

### Experiment with a smaller default run

I ran the existing tests against already built packages on macOS arm64, Node 26.13.0 and Vitest 5.0.4. I changed only the command-line selection. The trial excluded the first three files above. Neither timing includes installing dependencies, building, linting or type checking.

| Vitest selection | Files | Passed | Skipped | Wall time without coverage | Covered lines | Covered branches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| All | 204 | 2,361 | 3 | 43.85 s | 17,058 | 11,211 |
| Trial | 201 | 2,331 | 3 | 17.70 s and 21.33 s | 17,053 | 11,206 |

That is **51–60% less wall time** in two local trials. The three skips require the optional Dawn adapter. The skipped files in the trial were excluded from collection and are separate from those three cases. Coverage was measured in separate runs. The instrumented full run took 103 s. These are local observations with warm build outputs, not an expected CI speedup.

The trial lost five covered lines, five branches and no covered functions in the measured TypeScript. Four lines were in [GeoTIFF bounds reprojection](../../autk-db/src/use-cases/load-geotiff/use-case.ts#L242) and one in [building relation matching](../../autk-db/src/internal/process-osm-buildings/use-case.ts#L177). Add tiny independent cases for those two paths and the [PBF loader](../../autk-db/src/use-cases/load-osm-pbf/use-case.ts) branch. Recheck the coverage delta. Keep the city tests because the five lines do not measure dataset completeness, geographic correctness or the package scripts invoked in child processes.

The equivalent diagnostic command uses the current file locations. The fast package rules now run even when the two CLI cases are excluded.

```sh
npm exec -- vitest run \
  --exclude usecases/test/vitest/node/large/niteroi-pbf.test.ts \
  --exclude usecases/test/vitest/node/large/chicago-pbf.test.ts \
  --exclude usecases/test/vitest/node/large/urbane/urbane-pbf.test.ts \
  --exclude test/vitest/node/large/package-validation.test.ts
```

### Scope by module

The four main TypeScript naming conventions account for **341 files and 52,544 physical lines**, including comments and blanks. The corresponding source trees have 102,539 TypeScript lines. The test count excludes harnesses, reference generators, assets, inline consumer programs, Python tests and separate Node scripts. The WebGPU column counts files, including helpers and benchmarks. One file is not one test.

| Area | Vitest files / cases | Browser files | WebGPU files | V8 lines | V8 branches | V8 functions |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Core | 21 / 222 | 0 | 0 | 65.4% | 67.6% | 70.1% |
| DB | 35 / 448 | 0 | 0 | 93.4% | 86.2% | 95.8% |
| Map | 55 / 838 | 0 | 13 | 75.1% | 69.8% | 73.1% |
| Compute | 21 / 274 | 0 | 23 | 45.4% | 39.9% | 41.9% |
| Plot | 4 / 155 | 42 | 0 | 18.5% | 10.6% | 13.1% |
| UI | 12 / 60 | 5 | 0 | 52.0% | 45.4% | 53.4% |
| Umbrella and packaging | 3 / 86 | 0 | 0 | 0% | 0% | 0% |
| Applications | 53 / 281 | 37 | 15 | 31.6% | 29.7% | 30.5% |
| Gallery | 0 / 0 | 0 | 2 | 1.0% | 1.5% | 1.2% |
| **Total** | **204 / 2,364** | **84** | **53** | **47.1%** | **43.2%** | **42.2%** |

**Read these as Vitest source measurements only.** I used the matching [Vitest V8 provider](https://vitest.dev/guide/coverage) in an isolated audit setup and included every non-declaration TypeScript file in `autk*/src`, `usecases/src` and `gallery/src`, including unexecuted files. The 595 files contain 36,187 executable lines, 25,932 branches and 7,913 functions. Libraries alone cover 58.6% of lines and 50.6% of branches. The denominator is executable code, not physical lines. No repository dependency was added.

Browser, CSS, WGSL, SQL semantics, Python, generated packages and most subprocess work are outside this measurement. Workspace imports can resolve to built bundles while other tests import source. Umbrella consumers run separately against tarballs. Zero attributed source coverage is a reason to investigate a path, not proof that users get no protection. A global percentage would hide these differences.

### What ran outside Vitest before the migration

| Check | In default CI? | Local evidence on this tree |
| --- | --- | --- |
| UI Playwright | Yes | 130 passed, 2 forced-color cases skipped outside Chromium, 20.8 s across three engines. Visual references run in Chromium only. Reused the immediately preceding UI verification log on this snapshot. |
| Plot Chrome | No | 449 passed in 9.58 s |
| Applications Chrome | No | 290 passed in 19.83 s |
| [Compute WebGPU group](../../autk-compute/test/vitest/browser/webgpu/) | No | 74 named checks in 16.06 s. Includes 15 of the 16 non-benchmark Compute GPU files directly or indirectly, plus checks in the entry point and helpers. |
| Standalone WebGPU modules | No | 28 of 30 exited successfully. Compute classifier 1/1, Map 12/13, Gallery 1/2, applications 14/14. |
| Tutorial Node | No | 11 passed in 0.24 s across two files |
| Packed npm and pnpm consumers | Yes | Historical GitHub results only. Not repeated for this audit. |

These runners report different units. Playwright repeats scenarios across engines. The [original GPU runner](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-compute/test/run-webgpu.mjs#L85) checks for exceptions and prints the module's return value, which may contain a list, status, timings or metrics. A successful process is weaker evidence than a verified count of executed assertions. Standardize the summary and fail required jobs on missing adapters, empty discovery or unexpected skips. Keep benchmark timings separate from correctness outcomes.

The [inventory](13-test-inventory.csv) records one row per matching TypeScript file. Blank counts indicate that a runner did not report individual case counts. The aggregate result cannot be apportioned safely. `default_ci` describes discovery, so it includes optional cases even when skipped. Suggested triggers are a starting classification. The [coverage table](13-source-coverage.csv) compares the full Vitest run with the three-file trial for every measured source file. Empty percentages have no eligible sites.

Additional surfaces include the [tutorial browser harness](../../tutorial/test/playwright/e2e/pages.spec.ts), five [Pulse Python tests](../../usecases/scripts/urban_pulse_python), two manual Map HTML probes, eight GPU benchmarks, three Core benchmarks and the Pulse identity benchmark. I did not run these or regenerate scientific references. The [Compute example runner](../../autk-compute/test/run-examples.mjs) reads archived guides. Decide whether it checks historical compatibility or should follow current examples. [UI's Node search probe](../../autk-ui/test/fixtures/search-panel.node.mjs) is already invoked by Vitest and should be counted once.

### Two observed problems outside the current gate

1. **Map raster legend.** [The RGB test](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-map/test/raster-rgb.webgpu.ts#L91) queries `#autkMapLegend` and fails reading `style` on null. [Map creates instance-specific IDs](../../autk-map/src/map-ui.ts#L807). A temporary copy using the scoped ID pattern from [legend selection](../../autk-map/test/vitest/browser/dom/legend-selection.browser.ts) passed all six checks. Use one host-scoped lookup with an explicit missing-element assertion. Keep the pixel checks intact.
2. **Compute gallery.** [The test](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/gallery/test/compute.webgpu.ts#L56) runs the catalog sequentially inside one [60-second evaluation](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-compute/test/run-webgpu.mjs#L63). The tracked command timed out. With a temporary 240-second limit it reported all 17 lessons passed, then remained open until I stopped it at 4m 44s. This is still a failed run. Split the checks by lesson or small group, report the last active lesson, and investigate teardown separately. Require a clean process exit before enabling this gate.

Both original failures remain in the inventory. The diagnostics isolate likely harness problems. They do not establish a product regression. To reproduce on a WebGPU-capable Chrome installation, run these independently after building.

```sh
npm run test:webgpu -- raster-rgb.webgpu.ts
npm run test:e2e -- compute.spec.ts
```

## Quality by area

I inspected representative assertions, slow suites, shared setup, references and runner entry points. This was a complete file census within the stated patterns, with targeted review of assertions. I did not individually verify the scientific validity of every expected value or establish a repeated-run flakiness baseline.

| Area | Evidence and recommended improvement |
| --- | --- |
| Core | Camera reaches 96.5% of executable lines, roof triangulation 18.7%. Add tiny known polygons with holes, winding changes, degenerate edges and transformed coordinates. Assert area, finite vertices and preservation of holes independently of the implementation. |
| DB | Strongest measured branch coverage. Keep real DuckDB tests for malformed inputs, rollback and cleanup. Extend [small building fixtures](../../autk-db/test/fixtures/building-pipeline.ts) before adding any city dataset. Include one projected raster with independently computed bounds. |
| Map | `map.ts` reaches 83.2%, terrain 14.5%, renderer 26.2%. Preserve real shader, layer-order, pixel and picking assertions alongside fast invalidation tests. Require a rendered terrain slice for shader changes. |
| Compute | Workspace reaches 28.2% in Node, directional rendering 0%. [Independent numerical references](../../autk-compute/test/fixtures/reference.py), [GPU reference checks](../../autk-compute/test/vitest/browser/webgpu/algorithms/reference.webgpu.ts) and [readback checks](../../autk-compute/test/vitest/browser/webgpu/algorithms/release.webgpu.ts) deserve routine execution on relevant changes. Include the [external classifier](../../autk-compute/test/vitest/browser/webgpu/algorithms/classifier.webgpu.ts) explicitly. Record generator versions, seeds and tolerances with references. |
| Plot | Nearly all interactive behavior is outside the measured Node run. In [average snapshots](../../autk-plot/test/vitest/browser/dom/native-snapshot.browser.ts#L970), selected expected Y coordinates, series values and ticks are copied from actual output. This comparison cannot detect changes in those fields. Add one independently calculated average and scale fixture, then narrow any intentional exclusions. |
| UI | Good keyboard, overlay, responsive layout, sizing and visual checks across engines. [Contract discovery](../../autk-ui/test/vitest/node/integration/component-contracts.test.ts) searches Markdown and fixture source strings. Treat it as documentation lint. Keep browser assertions for the actual behavior. Pin time, locale, viewport, fonts and browser versions for visual references. |
| Applications | Vitest line coverage ranges from Chronicles 14.1% and TaxiVis 26.7% through Pulse 41.1%, Shadows 44.4%, Niterói 44.5% and Urbane 53.2%. Retain [Shadows reference comparisons](../../usecases/test/vitest/node/unit/shadows/shadow-profiler-reference.test.ts) and app-specific state transitions. Check one complete interaction per changed workflow, including a selected feature and its analytical result. |
| Gallery and tutorial | They exercise public examples and real assets. Run the affected lesson on change, validate index links, and check the entire catalog on schedule. Distinguish offline fixtures from live network availability. |
| Packaging | Installed consumers catch export maps, declarations, peer dependencies and asset delivery errors that source imports miss. Some [release tests](../../test/vitest/node/integration/release.test.ts#L421) match workflow text. Check parsed job dependencies, event conditions and artifact identity as well. |

### Redundancy and maintainability

I found **no evidence for a large deletion pass**. No full Vitest case name was repeated across files. A cross-file scan normalized whitespace, removed blank lines and lines beginning with import or comment markers, then compared exact contiguous sequences of retained lines. At eight lines and at least 144 characters it flagged **621 line occurrences across 39 files and 26 file pairs**. At 15 lines and 270 characters it found **252 occurrences across four files and two pairs**. Overlapping matches counted once per file and line. This screen misses renamed, reordered and semantically equivalent tests. The 621 occurrences are about 1.2% of physical lines, not an estimate of how many tests can be removed.

| Candidate | What to share | What to keep distinct |
| --- | --- | --- |
| [Dawn terrain](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-map/test/terrain-shader-gpu.test.ts#L24) and [Chrome terrain](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-map/test/terrain-shader.webgpu.ts) | 102 matching lines on the first side. Extract input generation and CPU reference math into a test helper. | Adapter setup, shader execution and backend-specific diagnostics |
| [Top-k](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-plot/test/filter-topk-catalog.browser.ts#L40) and [highlight inference](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/autk-plot/test/highlight-inference-catalog.browser.ts) | 24 matching lines in catalog setup. Reuse plot creation and cleanup. | Filtering and highlighting have different expected behavior. |
| DB vector loading, workspace precision, clipping warnings and decimal rows | Share setup and teardown. Measure startup separately. Reuse expensive immutable data only where safe. | Fresh schemas, failure recovery and per-case isolation |
| Package validation | Split pure metadata checks from repeated subprocess and dry-run packing. Build one verified package set for downstream consumers. | A few real invalid fixture packages and both installed package managers |
| City datasets | Keep tiny synthetic cases in routine CI. Split Chicago and Niterói so a change to one does not load the other. | Distinct geographic assertions, parser behavior and data integrity |

The largest files include [Map rendering](../../autk-map/test/vitest/node/unit/on-demand-rendering.test.ts) at 1,483 lines, Plot snapshots at 999 and DB building import at 833. Split by failure domain when that improves selection or diagnostics. Avoid starting DuckDB or Chrome repeatedly just to make files shorter.

Of 204 Vitest files, 44 mention `vi.mock(`, including 22 DB and 21 application files. Mocks can isolate an environment dependency. Pair mocked orchestration with one real boundary check. For a proposed deletion, identify which failure it alone can detect, introduce a small controlled error locally and check whether the remaining tests fail. Use [targeted mutation testing](https://stryker-mutator.io/docs/) on small deterministic modules when the distinction is unclear. Never derive the expected result through the same production helper under test.


## How to select tests safely

A common monorepo approach is to compute the changed projects and their downstream dependents from Git and a dependency graph, as in [Nx affected](https://nx.dev/docs/features/ci-features/affected). For Autark I would start with a small versioned set of rules on top of npm workspaces and the existing runners. The project graph is small. Many important dependencies are CSS, WGSL, binary datasets, package exports and interactions between modules in an application. They need explicit rules even with a task orchestrator.

Across the last 50 first-parent commits through `1dae4f9a`, ignoring `.doc/` and Markdown for this count, 19 touched a single project, 13 touched multiple projects, 13 also touched paths outside the ten project roots, and five had only documentation. Nine of the single-project changes were in `usecases`. Selecting by application within that directory matters. This is an estimate of scope, not a simulation of CI savings. Documentation that a test or program reads must still trigger that consumer.

### Why a single command is insufficient

I tested [Vitest related](https://vitest.dev/guide/cli#vitest-related) on this checkout using one input at a time. It traces static imports. Real consumer boundaries and non-imported inputs need other signals.

| Input | Selected Vitest files / cases | What else should run |
| --- | ---: | --- |
| `autk-core/src/crs.ts` | 8 / 64 | All eight were Core. Include DB workspace precision, Map projection, terrain and affected application measurements. |
| `autk-ui/src/styles/tokens.css` | 0 / 0 | Playwright visuals and interactions, representative mobile and desktop applications |
| `autk-ui/README.md` | 0 / 0 | Component contracts read the file through the filesystem. |
| `autk-ui/src/interaction/drawer.ts` | 7 / 26 | Browser focus, resizing and restoration in the inspector |
| `autk-map/src/shaders/terrain.vert.wgsl` | 26 / 336 | The selection spans other projects but never runs the WebGPU browser check. |
| `autk-compute/src/engine.ts` | 10 / 83 | GPU algorithms, model lifecycle, external registration and consuming examples |
| `usecases/src/urbane/src/compute-impact.ts` | 6 / 61 | Urbane scenario, sky impact and visual feedback |

Of the Vitest files, 193 contain relative source references, 76 mention workspace package names and 22 contain file reads. These groups overlap. Even a correct import graph for the Node suite cannot select every browser harness. Use related tests for fast local feedback and add area rules before merging.

### Proposed triggers

These are additive. An overlapping test executes once per required environment. A test change always runs the changed test. A fixture, shared harness, baseline or reference change runs all its readers.

| Change | Minimum PR selection |
| --- | --- |
| Pure prose with no executable or consumed content | Validate links and references. Record why code checks are unnecessary. |
| Core identity, geometry, CRS, protocols or shared types | Broad library tests and consumer type checks. Include application contracts for durable IDs, picking, projection or measurement as applicable. For uncertain shared impact, run the full correctness set. |
| DB CSV or row conversion | DB tests and relevant application import checks. Skip city loads unless a shared loader is affected. |
| DB OSM, clipping, raster, reprojection, or city data | DB tests, real affected city imports, related Map rendering and relevant app loading |
| Map renderer, controls or WGSL | Map Vitest, relevant GPU modules, integrated controls and application behavior. A shared renderer change selects all Map GPU checks. |
| Compute internals, pipeline, or shared shaders | Compute Vitest and GPU group, classifier, dependent applications and relevant gallery lessons. Apply reference checks to any numerical change. |
| Plot | Plot Vitest and Chrome checks, consuming brush, coordinated selection and filtering workflows |
| UI components, interaction or styles | UI Vitest and Playwright, app workflows using the changed controls. For global CSS include all browser consumers. Preserve the Chromium visual baseline and other engines' behavioral checks. |
| Application or gallery only | That application or example, its shared input contracts and associated browser or GPU cases. Shared shell, assets or templates broaden this. |
| Public exports, declarations, Vite plugin, npm metadata or build tooling | Package and consumer tests including npm, minimum-Node pnpm and deployed browser assets. Include all affected dependents. |
| Lockfile, shared config, selection rules, unresolved dependencies, missing diff or unknown paths | Broad verification. Use the full release gate for release infrastructure or any candidate. |

For example, a change to the Urbane CSV dialog should run the CSV parsing and score tests and the corresponding browser workflow. It should not load Manhattan or run every Plot case. A change to the shared CRS conversion can alter DB data, Map rendering and application measurements even though only Core was edited.

### Execution strategy

1. **Calculate the change set.** Locally compare staged files with HEAD. On PRs use the merge base with the target branch. On main compare with the last successfully verified ancestor and include intervening changes. Fetch enough history and include both sides of renames and deleted paths. Fall back to broad checks if the baseline is missing.
2. **Produce an inspectable plan.** Expand paths to affected projects, consumer features and environments. Record reasons and skipped groups. Discover new files automatically by convention, with explicit exceptions for helpers and benchmarks. Fail on unassigned tests or empty required groups. Keep one required CI status that always runs. GitHub documents that [skipping the entire workflow through path filters can leave checks pending](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onpushpull_requestpull_request_targetpathspaths-ignore).
3. **Separate build requirements from test selection.** [Make](../../Makefile) already shares the build for `make test typecheck`. Root `npm test` also builds through `pretest`. The [Vitest configuration](../../vitest.config.mjs) imports the DB Vite plugin even for UI tests. Initially keep the clean build, then isolate config dependencies and build prerequisites in order. Cache outputs by source, transitive dependencies, lockfile, compiler and platform. Never reuse stale `dist` or untrusted artifacts for publication.
4. **Group work by environment.** Invoke each selected Vitest or Playwright configuration once. Run fast checks early, and run independent browser or data jobs concurrently when the queue permits. Limit memory-heavy city imports and simultaneous GPU clients. Measure startup and queue overhead before [sharding Playwright](https://playwright.dev/docs/test-sharding). Cancel superseded PR runs only. Evaluate a lower-queue runner for platform-neutral tests after checking browser, binary and snapshot compatibility.
5. **Verify the plan itself.** Test CSS, shaders, docs read as fixtures, changed tests, deleted files, shared configs, unknown files, release candidates and combinations. Publish a summary with required, executed, skipped and failed groups. A failed, canceled or missing required group must block success.

Existing commands already permit focused development after building current dependencies. Each line is independently useful.

```sh
npm exec -- vitest run autk-ui/test
npm run test:browser -w autk-ui
npm run test:unit -- usecases/ urbane-csv
npm run test:browser -w usecases -- urbane-csv
npm run test:browser -w autk-plot
npm run test:webgpu -w autk-compute
npm run test:webgpu -- classifier.webgpu.ts
```

With current build outputs, UI Vitest took 0.90 s, Compute 0.82 s and Map 2.02 s independently. These timings exclude browser checks. A mandatory local hook that always builds all packages would erase much of the benefit.

## When to run what

| Point | Proposed policy | Initial target, excluding queue time |
| --- | --- | --- |
| Editing and local commits | Related fast checks for the staged change. Allow an explicit broader run. Keep enforcement in CI. | Under 10 s with current builds for a small edit |
| PR update | Affected lint, types, unit and integration checks plus relevant browser, GPU, data and packaging cases | First useful failure under 2 min, typical small change under 5 min |
| Push to main | Initially retain today's CI for release safety. Later use affected checks plus shared smoke tests and candidate detection. | Track p50 and p95 separately for jobs and queue |
| Nightly when main changed | All correctness suites, city fixtures, browser and GPU checks, coverage and comparison with the selection plan. Periodically run specialized Python, tutorial, performance and compatibility checks. | Report new failures with the responsible group by the next working day |
| Release candidate | Clean build of the exact commit, all correctness, dataset and reference suites, supported environments, all browser and GPU checks, installed consumers and verified artifacts. Run controlled performance comparisons for release-sensitive workloads. | Require complete evidence before publication |

These are proposed budgets, not promises. A nightly run catches selection mistakes while changes are still easy to diagnose. The expensive combination of every environment, deployment mode, release artifact and performance comparison belongs at release time. Run a relevant subset earlier whenever that exact behavior changes.

### Protect publication

[Publish](../../.github/workflows/publish.yml) can start after a successful main push to CI when `NPM_RELEASE_ENABLED` is true. The [resolver](../../.github/scripts/resolve-release-run.mjs) validates the run and checks package versions against release history. It identifies artifacts as `npm-packages-<run_id>-<run_attempt>`. A selective green run must never stand in for release verification.

Start with selective PRs only. Before narrowing main, reuse the [existing version and trust logic](../../.github/scripts/release.mjs) to require full verification for candidates, including an outstanding version change from an earlier commit. If detection is uncertain, require broad checks and block publication until resolved. Only the fully verified job may upload releasable archives. Verify the exact SHA, run, attempt and tested package digests at staging. Test [finalization](../../.github/workflows/finalize-release.yml) and publication together, including reruns, missing artifacts and a successful partial run that must be rejected.

## Rollout and success criteria

1. **Repair and measure first.** Fix raster selection and gallery teardown, add machine-readable counts to the runners and record job, queue and case timings. Confirm required hardware availability. Make every supported suite discoverable from one command. Keep an explicit manual full-run option.
2. **Separate the three expensive files.** Restore the small coverage delta with focused fixtures. Keep the original cases selectable by risk and schedule. Extract the terrain and Plot helpers. Fix the average snapshot blind spot before adding more snapshots.
3. **Trial selection without skipping checks.** For at least 20 representative changes, compare planned groups with broad runs on the same SHA. Include deliberately broken examples in selector tests. Investigate every failing group the plan would have missed. Observe real runtime and cancellation cost. Zero unexplained misses is a rollout criterion, not proof that future changes are safe.
4. **Enable affected PR checks, then revisit main.** Start with applications and UI. Keep shared changes conservative. Track missed failures, unexpected skips, median and p95 feedback time, setup cost and changes in branch coverage by package. Widen rules immediately on a missed failure.
5. **Improve coverage where failures matter.** Collect full V8 results on schedule and changed-code results on PRs when feasible. Add browser source coverage with source maps before merging any metrics. Deduplicate by source location. Track WGSL outputs, numerical errors, accessible interactions and package contracts separately. Use small known-answer cases and invariant tests for new branches. Review uncovered high-risk changes and avoid a global line threshold that rewards execution without assertions.

**Start with steps 1 and 2 together.** They improve reliability and isolate the largest costs while preserving the current gate. The selector can then be evaluated against that baseline.
