# Testing Autark

Autark uses two test frameworks. **Vitest** exercises modules directly in Node or in a real browser. **Playwright Test** drives complete pages and verifies behavior across browsers. Vitest Browser Mode uses Playwright to launch Chrome. Vitest still registers, runs and reports those tests.

Use `npm run test:dev` while editing and `npm run test:task` when finishing a task. Local commits do not trigger a hook. See the [CI and release policy](EXECUTION.md) for the additional checks GitHub runs.

## Local development

Run from the worktree root after installing dependencies. Group related edits before each check.

```sh
npm run test:dev -- --plan       # preview pending checks without building or updating the cache
npm run test:dev                 # run the iteration
npm run test:task -- --list      # show and run the accumulated task checks
npm run test:task -- --base=main # include committed changes since the merge base
npm run test:dev -- --fresh      # recheck the current diff and rebuild prerequisites
```

If another server uses port 4180, set `AUTK_GALLERY_PORT` to an available port for the Gallery tests. For example, run `AUTK_GALLERY_PORT=14180 npm run test:task`. Playwright starts its own server in the current checkout.

Both commands accept these options. The first run compares the working tree with HEAD, including staged, unstaged and untracked files. Each subsequent run checks changes since that command last succeeded against the same base. Run the task check before committing or specify a base that includes the work. A successful iteration leaves all pending task checks intact. For example, edit UI01, run `test:dev`, edit UI12, then run `test:dev` again. The second iteration sees UI12. The first task check sees both edits.

The [selector](impact.mjs) and [ownership rules](owners.mjs) are shared by development, task, affected, PR and ordinary main checks. Given the same changed paths and revision, they select the same correctness files. Only the local iteration and task commands subtract previously verified work.

| Change | Selected tests |
| --- | --- |
| Library implementation, including Core or the umbrella | That library, the cross-module tests involving it and all Gallery tests |
| One use case | That application, including any large data tests and contracts shared with another app |
| Shared application helper or asset | The applications that consume it. Public data edits also check the dataset inventory. Unknown shared application files select the usecases workspace. |
| Tutorial or Gallery | That workspace alone |
| One existing test | That file |
| Test tooling or workflow | Verification infrastructure tests |
| Shared build input or unknown root path | All libraries, root checks and Gallery |
| Project guidance and ordinary reports | No tests. Package READMEs and release instructions have executable contracts. |

For changes in several areas, the runner combines selections and executes each file once. Code checks include lint, the necessary builds and type checks for selected workspaces with TypeScript projects. A build can include additional libraries required by a consumer such as Gallery. The use cases share one TypeScript project. Add explicit ownership for dynamic dependencies and a [regression test](vitest/node/unit/impact.test.mjs) when adding a new boundary or application.

Each worktree stores separate checkpoints in `.cache/tests/dev/` and `.cache/tests/task/`. The [cache](local-cache.mjs) checks file contents, configuration, lockfiles, runtime settings and previous build outputs. Changes during execution, failed tests and interruptions leave work pending. Shared build records under `.cache/tests/builds/` require matching source, dependency and artifact fingerprints. The first run can rebuild prerequisites even after a manual build. Use `--fresh` after external changes such as a browser upgrade. Reports include runner timings, and the local completion line includes preparation time.

## Verify before pushing

Run `npm run hooks:install` once per clone. Git invokes the [hook](check/pre-push) on push. The installer leaves other Git hooks intact. If you already use a pre-push hook or a custom hooks directory, integrate this hook into your existing dispatcher. Pass both Git arguments and the complete original stdin to each check and propagate failures.

| Local command | When to use it | Checks beyond the clean install |
| --- | --- | --- |
| `npm run check:pr` | Before opening a PR or pushing a feature branch | Merge with current main and verify the affected files. Check installed consumers when selected. |
| `npm run check:main` | Before integrating into main | Apply the same rules since the last successful main ancestor, including intervening failed pushes. |
| `npm run check:release` | Before an authorized release or tag | Full correctness (including `usecases/` and `tutorial/`) and coverage, Compute release benchmark, installed npm and pnpm consumers, Vite deployment and packed browser tests |

The [shared runner](check/verify.mjs) performs the same checks locally and in [Actions](../.github/workflows/ci.yml). Manual CI runs and pushes to main always use the main profile. Start [Verify npm release](../.github/workflows/verify-release.yml) explicitly on main for an authorized release. See the [release procedure](../.doc/NPM-RELEASE.md). Artifact upload, remote permissions and publishing remain GitHub responsibilities.

- **Manual commands** include current tracked edits and non-ignored new files. The PR command fetches main from origin. Use `npm run check:pr -- --base=origin/main` to test a specific local base. The main command looks for the last successful main ancestor. Missing history expands the test selection.
- **Git pushes** use each outgoing object ID and destination from Git. The hook checks feature branches even without an open PR. Deletions have no code to check. For main, the hook looks up the previous verified revision through GitHub CLI. It never queries publication settings. If the history is unavailable, the shared selector expands coverage. Other refs, including tags, also use the release profile. A merge conflict, missing runner, unavailable PR base or failed check blocks the push.
- **Isolation** keeps your working tree, index, installed dependencies and build output intact. The temporary clone uses the pinned Node and npm versions. Allow network access for the initial tool downloads, dependencies, browser engines and remote comparison. The local runner uses Git, Make, curl, tar and a WebGPU-capable Chrome installation. macOS matches the CI visual reference environment. Other platforms cannot reproduce all platform-specific checks.
- **Reuse** applies only to successful local checks for the same profile, source revision, base, resulting tree and environment fingerprint within 30 minutes. The tree covers the lockfile and test definitions. Use `--fresh` to rerun after an external change. Reports are under `.cache/verification/reports/<profile>/`. GitHub runs independently.
- A local hook applies only to pushes from that checkout. Server-side merges, other clones and Git clients that skip hooks require independent CI enforcement.

## Test ownership

**Each module must verify its public contracts with its own tests, independently of its consumers.** For each public behavior, identify an input and an observable result that would change if the contract broke. Include relevant edge cases and failure behavior. Use the module's public entry point and independently calculated expectations where practical.

Consumers own the checks that require integration. For example, [Core tests](../autk-core/test/vitest/node/unit/terrain-surface.test.ts) verify that terrain triangles preserve holes and coastlines. [Map tests](../autk-map/test/vitest/browser/rendering/terrain-shader.webgpu.ts) verify that the GPU interpolates elevations and joins neighboring patches correctly. Each suite can catch a different defect.

Measure the module on its own before consulting combined coverage. For Core, run these commands from the repository root.

```sh
npm run test:unit -- autk-core/
node_modules/.bin/vitest run autk-core/test --coverage \
  --coverage.include='autk-core/src/**/*.ts' \
  --coverage.reportsDirectory=.cache/tests/isolated/autk-core
```

This example covers Node tests. For modules with browser, GPU or cross-browser contracts, include the module's own tests in those environments in the review. Combined coverage can reveal code exercised only by consumers. Check that the owning module has an assertion for the relevant behavior.

## Select tests from Git

Run these commands from the root after `npm ci`.

```sh
npm run test:plan -- --list                    # show the reasons and individual files
npm run test:affected -- --staged              # select from the index
npm run test:affected -- --base=origin/main    # include committed branch changes
npm run test:affected -- --built               # reuse up-to-date builds
```

The default comparison includes staged, unstaged and untracked files relative to HEAD. A base ref uses its common ancestor with HEAD. Renames affect both paths. `--staged` selects paths from the index, but tests still execute the working tree. Use `--full` for an explicit full diagnostic. The legacy `--broad` option has no effect.

### Run an individual suite

Use `--suite` instead of a Git comparison to select the named suite alone. These commands use the same catalog and build prerequisites as affected checks.

```sh
npm run test:plan -- --suite=urbane --list
npm run test:affected -- --suite=urbane
npm run test:affected -- --suite=autk-map
npm run test:affected -- --suite=integrations
```

Available suites are `autk`, `autk-core`, `autk-compute`, `autk-plot`, `autk-map`, `autk-db`, `autk-ui`, `integrations`, `gallery`, `tutorial`, `chronicles`, `niteroi`, `provenance`, `pulse`, `shadows`, `taxivis` and `urbane`.

Review `.cache/tests/plan.json` for the comparison, reasons, build order and selected files. Reasons can overlap. Each selected file runs once per configured environment. The installed-package flag describes an additional CI step. Use the [package commands](../README.md#tests-and-verification) to exercise tarballs locally.

## Run tests

Install the workspace dependencies and build once with `make build`. Rebuild after editing a package that another workspace imports through its published exports. The focused commands reuse the current build. The root `npm test` and `make test` continue to build and run the Vitest Node suite, including large Node fixtures.

```sh
npm run test:unit
npm run test:fast
npm run test:browser -w usecases -- urbane-csv
npm run test:webgpu -- raster-rgb.webgpu.ts
```

| Root command | Scope |
| --- | --- |
| `npm run test:dev` | Incremental feedback on recent edits |
| `npm run test:task` | Accumulated task checks with owning workspace types |
| `npm run test:plan` | Explain the Git selection without building or running tests |
| `npm run test:affected` | Build prerequisites and run selected correctness files |
| `npm run test:inventory` | Print file assignments without running tests |
| `npm run test:unit` | Focused Node checks of library and application logic |
| `npm run test:integration` | Regular Node boundary tests including DB, tooling, assets and the tutorial |
| `npm run test:fast` | Unit and integration together, excluding large fixtures |
| `npm run test:large` | Niterói, Chicago, Manhattan and Monaco imports, package validation fixtures and the Niterói road picking workflow in WebGPU Chrome |
| `npm run test:browser` | Playwright UI tests and Vitest browser checks for Map controls, Plot and applications |
| `npm run test:webgpu` | GPU correctness including the Compute group, classifier, Map and applications |
| `npm run test:e2e` | Gallery lessons, workspace examples and the seven tutorial pages in Chrome |
| `npm run test:full` | All the correctness groups above, once per environment |
| `npm run test:coverage` | Full correctness run plus V8 coverage in Node and Chromium |
| `npm run test:benchmark -- building-load` | Filter performance runs by filename. Without a filter set `AUTK_CORE_BASELINE` to an earlier Core ESM bundle for facade comparison. |

All focused groups accept literal path fragments after `--`. Multiple fragments must all match the file path. For example, `npm run test:unit -- autk-map/ terrain` selects only Map unit files with “terrain” in their path. An empty match fails. The full and coverage commands reject filters.

For DB changes, choose the smallest group that can detect the issue.

```sh
npm run test:unit -- autk-db/
npm run test:fast -- autk-db/
npm run test:large -- autk-db/
npm run test:integration -- vector-loading
```

The first command covers isolated checks such as PBF decoding. The second adds real DuckDB imports and queries on small inputs. The third runs the offline city extracts. The last command checks both DB vector exports and their use in Map and Compute. The [cross-module test](vitest/node/integration/vector-loading.test.ts) lives at the repository root so the DB suite can run independently.

Use `npm run test:large -- chicago-pbf` or `npm run test:large -- niteroi-pbf` to isolate one application dataset. For a smaller end-to-end data check, `npm run test:webgpu -- db-compute-views` verifies that computed scores and selections follow feature IDs through a reordered map and a filtered table.

Use [`useDatabase()`](../autk-db/test/fixtures/database.ts) for public API tests that need a real Node worker. It initializes and destroys the database once per file when called at the top level. Give spatial writes a distinct workspace per case to isolate clipping and CRS configuration. See the [tabular import tests](../autk-db/test/vitest/node/integration/tabular-import.test.ts) for an example.

For Compute, start with the contract you changed.

| Command | Behavior |
| --- | --- |
| `npm run test:unit -- autk-compute/` | Validation, model serialization, geometry preparation and device lifecycle |
| `npm run test:webgpu -- autk-compute/ reference.webgpu.ts` | All built-ins against [independent numerical references](#compute-numerical-references) |
| `npm run test:webgpu -- autk-compute/` | The entire Compute GPU group, including references, readbacks and custom pipelines |
| `npm run test:integration -- render-layer-parity` | Map and Compute agreement on layer preparation |
| `npm run test:webgpu -- compute-inputs` | Gallery taxi aggregation and the road length shader |

For Map, choose the environment by what the test must observe.

| Command | Behavior |
| --- | --- |
| `npm run test:unit -- autk-map/` | Camera, geometry, layer state, terrain sampling, tile selection and resource management |
| `npm run test:browser -- autk-map/` | Attribution, legend layout and Canvas 2D tile themes without a WebGPU adapter check |
| `npm run test:webgpu -- autk-map/ picking` | Overlapping features and camera alignment in projected workspaces |
| `npm run test:webgpu -- autk-map/` | All Map rendering tests, including interaction, sizing, terrain and shader readback |
| `npm run test:webgpu -- map-plot` | Linked selection between Map and a Plot with reordered records |

Use the [Map scene fixture](../autk-map/test/fixtures/map-scene.ts) for pixel comparisons. Each case owns a fresh map. The fixture checks GPU validation errors, releases temporary resources and removes the host element. For a DOM or Canvas 2D assertion, use an ordinary Vitest browser test in `browser/dom`.

For Plot, use Node to check data transformations and Chrome to check how the results are drawn.

| Command | Behavior |
| --- | --- |
| `npm run test:unit -- autk-plot/` | Transform registration, row shapes, provenance, aggregation and numerical equivalence |
| `npm run test:browser -w autk-plot -- native-snapshot` | Compare built-in drawings and selections against [historical references](#plot-baselines) |
| `npm run test:browser -w autk-plot` | All Plot DOM and SVG checks, including snapshots, custom plots and pointer interactions |
| `npm run test:browser -- plot-ui.browser` | One committed selection and clear across two linked plots without feedback |
| `npm run test:webgpu -- map-plot` | Selection between a Map and a Plot with different row orders |

For UI, choose the narrowest check that can observe the change. The [component table](../autk-ui/README.md#component-contracts) names each browser fixture.

| Command | Behavior |
| --- | --- |
| `npm run test:unit -- autk-ui/` | Choices, links, camera and region codecs, cancellation and layout validation |
| `npm run test:fast -- autk-ui/` | All UI Node checks, including documentation and the built package in a consumer without DOM types |
| `npm run test:browser -- autk-ui/ vitest/` | Direct control bindings, disposal, workspace state and native DOM events in Chrome |
| `npm run test:browser -- autk-ui/ accessibility/` | Component usage, axe audits and forced colors in three engines |
| `npm run test:browser -- autk-ui/` | The CI browser group, including Vitest Browser, Playwright behavior, accessibility and supported visual references |
| `npm run test:integration -- ui-examples` | Standalone Gallery programs against built package declarations, including `autk/map-ui` |

For the umbrella package, choose between the public API, a real map and packaging infrastructure.

| Command | Behavior |
| --- | --- |
| `npm run test:integration -- autk/` | Compare the built namespaces, subpaths and standalone modules in native Node and type-check the README examples. |
| `npm run test:browser -- autk/` | Exercise the three map adapters with local models, including keyboard focus and cleanup. No GPU is needed. |
| `npm run test:webgpu -- map-controls.webgpu` | Check that the native map UI and the adapters stay synchronized on the same map. |
| `npm run test:integration -- package-rules` | Check dependencies, types and bundle rules against small filesystem fixtures. |
| `npm run test:large -- package-validation` | Exercise the CLI with real npm file selection for valid and invalid fixtures. |
| `npm run validate:packages` | Check the contents npm would ship for all seven built packages. Use a clean build without concurrent watchers writing to `dist`. |

The [export checks](../autk/test/fixtures/exports.mjs) also run against installed tarballs in `npm run test:packages` after `npm run pack:packages`. The README check compiles both examples against the built exports.

Plot and UI run without a GPU adapter. For WebGPU checks, Chrome must support WebGPU. Set `CHROME_BIN` to override the installed Chrome executable. For UI tests install the Playwright browsers with `npm exec -- playwright install chromium --only-shell firefox webkit`. Pixel comparisons run only in Chromium on macOS. Chromium, Firefox and WebKit all verify the native switch and keyboard focus with forced colors active. The browser GPU tests require a WebGPU adapter and fail when none is available. The [terrain shader tests](../autk-map/test/vitest/browser/rendering/terrain-shader.webgpu.ts) run in Chrome without a Node WebGPU dependency.

Grouped commands fail if a selected test is skipped. Select supported environments in the framework configuration before collection, as in the [UI browser projects](../autk-ui/playwright.config.ts). Keep optional performance work in the benchmark group.

`test:full` does not publish packages or run performance comparisons. Lint, type checking, isolated package installs and Python data tools retain their own commands. See [project verification](../README.md#tests-and-verification) for release checks.

## Add a test

Place each test in its owning workspace. The directory determines the environment and purpose. Create only the branches you need. Within a branch, mirror the feature hierarchy when useful.

```text
<workspace>/test/
├── vitest/
│   ├── node/
│   │   ├── unit/            Pure logic and isolated contracts
│   │   ├── integration/     Dependencies, files, databases and package boundaries
│   │   └── large/           Full datasets and expensive package fixtures
│   └── browser/
│       ├── dom/             DOM, SVG, Canvas 2D and Plot interaction
│       ├── rendering/       Map pixels, picking and shaders
│       ├── webgpu/          Compute algorithms, pipelines and workspace
│       ├── integration/     Cross-module and application behavior with a real DOM or GPU
│       ├── large/           Expensive browser workflows
│       └── benchmarks/      GPU performance experiments
├── playwright/
│   ├── accessibility/       Accessibility tree and automated audits
│   ├── behavior/            Keyboard, focus, resizing and cross-browser interaction
│   ├── visual/              Screenshot comparisons
│   └── e2e/                 Full pages and user journeys
├── fixtures/                Shared data, builders and reference generators
└── benchmarks/              Standalone Node measurements
```

The root [catalog](catalog.mjs) discovers tests across workspaces. Keep helpers free of test suffixes. Choose the environment by what the assertion needs to observe.

| If you need to verify… | Put the test in | Example |
| --- | --- | --- |
| Computation in Node | `vitest/node/<purpose>/*.test.ts` or `*.test.mjs` | [Core geometry](../autk-core/test/vitest/node/unit/polyline-builder.test.ts) |
| Layout or events in a real document | `vitest/browser/{dom,integration}/*.browser.ts` | [Shadows inspector](../usecases/test/vitest/browser/integration/shadows-workspace.browser.ts) |
| GPU outputs or rendering | `vitest/browser/{webgpu,rendering,integration}/*.webgpu.ts` | [Raster colors](../autk-map/test/vitest/browser/rendering/raster-rgb.webgpu.ts) |
| UI across engines or at page level | `playwright/<purpose>/*.spec.ts` | [UI accessibility](../autk-ui/test/playwright/accessibility/components.spec.ts) and [Gallery](../gallery/test/playwright/e2e/compute.spec.ts) |

Use the same Vitest imports in both environments. Browser tests can import `page` from `vitest/browser` to change the viewport. Use the [GPU fixture](fixtures/webgpu.ts) to check adapter availability and retain measurements in the Vitest JSON report. For instance, a GPU check can register `test('renders the selected layer', gpuCase(checkLayer))`, where `checkLayer` throws on a mismatch and returns named checks or measurements. The [WebGPU example](../autk-compute/test/vitest/browser/webgpu/algorithms/classifier.webgpu.ts) exercises a third-party algorithm.

Use the same assertion standard in every environment.

- Name the input condition and observable outcome. Prefer public contracts and independent reference values. Include units, tolerances and seeds where relevant.
- Keep the smallest representative input in everyday tests. Reserve complete datasets for data integrity and integration failures that small inputs cannot reveal.
- Isolate state. Release devices, databases and event listeners in cleanup. Wait for an observable condition with a bounded deadline.
- Share setup and reference data across environments. Keep assertions specific to the behavior each environment can observe.
- Separate timing distributions from correctness. When a test measures both, deterministic correctness assertions decide whether the correctness run passes.

## Interpret the reports

Each grouped run writes `inventory.json`, `summary.json` and individual framework reports under `.cache/tests/<group>/`. A rerun replaces that group's output. Counts are local to a runner. A GPU module can represent a set of numerical assertions, and Playwright repeats behavior across engines. Look at the individual JSON files for case names, skips, measurements and errors. The runner fails on missing selected files, empty required runs, failures, skipped or unfinished cases and Playwright tests that passed only on retry. Platform-specific cases register only on supported engines.

Coverage reports live under `.cache/tests/coverage/`.

- `node/coverage-summary.json` and `node/coverage-final.json` contain Vitest’s V8 results for Node, including unexecuted TypeScript.
- `vitest-browser/coverage-final.json` contains native Vitest Browser coverage.
- `playwright.json` contains Chromium counters for UI and Gallery pages remapped through Vite source maps. Normal UI runs exercise built package exports. The tutorial exercises built bundles and contributes pass/fail results only.
- `lines.json` reports executable, Node, browser and combined covered line counts per package and file plus uncovered line numbers. A line reached in both environments counts once. The denominator is Vitest's executable TypeScript lines.

The combined result excludes raw source viewers, built bundles without source attribution, CSS, shader execution, SQL and worker internals. A zero browser count can indicate that an import resolved to a compiled bundle. Function and branch identities depend on the transform, so these measurements stay separate. Use explicit GPU result checks, accessibility assertions and numerical references alongside coverage percentages.

## Map elevation samples

[elevation-regions.json](../autk-map/test/fixtures/elevation-regions.json) contains unmodified elevation patches decoded from publicly accessible Mapzen Terrain Tiles on AWS on November 12, 2026. Each patch records its zoom, tile address, pixel bounds, source URL, and the SHA-256 of the complete source PNG. Values use the documented Terrarium formula and are in meters. Pixels outside the stored patches are missing in the test lookup; they are never treated as measured zero elevations.

The cases cover the Rio coastline, the Alps, the Grand Canyon, the Netherlands, the Dead Sea, the North Pacific, and the Sahara. Real samples complement controlled tests with injected errors, cliffs, ridges, valleys, below-sea-level surfaces, resolution changes, missing neighbors, and tile-boundary defects. They do not establish worldwide error-detection guarantees.

The Rio fixture includes the source pixel at zoom 14, tile 6227/9266, local pixel 5/119. It decodes to -2762.078125 meters despite neighboring near-sea-level heights. Its coarser zoom-13 data provide a near-sea-level reference. The same generic settings used for every other region repair this sample.

Source and license references:

- [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/)
- [Mapzen/Terrain Tiles attribution and underlying data licenses](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)
- [Terrarium format](https://github.com/tilezen/joerd/blob/master/docs/formats.md#terrarium)

## Plot baselines

Outputs of the original autk-plot 4.1.1 (autark commit `3f8b31c`) for the cases
in [baseline-cases.ts](../autk-plot/test/fixtures/baseline-cases.ts). Use these frozen results when comparing current transforms, selection and interaction behavior.

- `transforms.json`: `run()` for every transform preset used by the gallery,
  and `reduceBuckets()`. Recorded in Node; checked by `baseline-transforms.test.ts`.
- `interactions.json`: marks, selection and emitted selections after each step
  of the gallery plot examples (clicks, brushes, external selections). Recorded
  in Chrome, where brushes use the real SVG geometry; checked by
  `baseline-render.browser.ts`.

They were recorded once from the original sources with the same cases and
`replay()`; they are not regenerated from this package.

### Inputs

[neighborhoods.json](../autk-plot/test/fixtures/neighborhoods.json) contains the 38 property records from
`usecases/public/data/mnt_neighs_proj_landuse.geojson` in their original order. Removing
`landuse` reproduces the properties of `gallery/public/data/mnt_neighs_proj.geojson`.
[The loader](../autk-plot/test/fixtures/fixtures.ts) creates fresh features with null geometry and stable
session IDs. Plot reads the properties, so neither application nor its polygons are
required to run these tests. Preserve the row order when working with recorded selections.

### Native drawings

`natives.json` is a separate record of the hand-written renderers before their migration
to registered plots. [The comparison](../autk-plot/test/vitest/browser/dom/native-snapshot.browser.ts)
applies documented changes in memory. For monthly averages it computes positions from
the input events and recorded selections. For histograms it derives ten equal ranges
from the area values and includes the empty range. Keep the historical files unchanged
when correcting an expectation for an intentional behavior change.

## Compute numerical references

Vitest reads the two checked-in JSON files directly. The Python environment is only needed to verify or intentionally update their values. Both scripts run independently of Autark.

From the repository root, in an isolated Python environment, use the versions verified with CPython 3.14.7.

```sh
python -m pip install numpy==2.5.5 scipy==1.18.1 scikit-learn==1.10.0 esda==2.10.0 libpysal==4.15.1
python autk-compute/test/fixtures/reference.py --check
python autk-compute/test/fixtures/moran-reference.py --check
```

The checks compare the generated JSON in memory. Keys, array lengths and integers must agree exactly. Floating-point comparisons allow absolute or relative differences up to 1e-12 for differences in reduction order. Omitting `--check` overwrites the corresponding JSON file. Review any difference against the documented algorithm convention before accepting it.

### What each reference establishes

[reference.py](../autk-compute/test/fixtures/reference.py) uses NumPy seed 164 and rounds coordinates to multiples of 1/1024. The [browser tests](../autk-compute/test/vitest/browser/webgpu/algorithms/reference.webgpu.ts) fit models on 144 rows, serialize them and predict on 24 held-out rows without labels. The registry must match the set of named comparisons.

| Reference | Expected behavior | GPU absolute tolerance |
| --- | --- | --- |
| NumPy | Population moments and correlation | 1e-5 |
| scikit-learn | Standard and min-max scaling, linear and ridge regression, logistic probabilities, five-neighbor regression and Gaussian kernel density | 1e-5 |
| scikit-learn PCA | Scores after aligning the arbitrary sign of each component, plus explained variances | 1e-5 |
| scikit-learn classification and clustering | Five-neighbor votes, K-means and DBSCAN partitions after relabeling, including the noise sentinel | Exact |
| scikit-learn K-means | Lloyd inertia with matching initial observations from seed 42 | 1e-4 |
| SciPy Dijkstra | Directed shortest distances with one or two sources and unreachable nodes. The test also checks hand-derived predecessor indices. | Exact |
| PySAL | Global Moran's I with row-standardized chain weights | 1e-6 |

[moran-reference.py](../autk-compute/test/fixtures/moran-reference.py) uses PySAL for the observed statistic and standardized weights. Python reproduces the specified permutation stream with seed 73 and 999 draws. The [Compute test](../autk-compute/test/vitest/browser/webgpu/algorithms/moran.webgpu.ts) compares the seeded tail probability within 1e-6 and checks it against all 24 arrangements of four observations within 0.01. Exhaustive enumeration checks the sampling result independently of the shared stream convention.

The [gallery integration](../gallery/test/vitest/browser/integration/compute-inputs.webgpu.ts) compares taxi fares and trip durations under four- and eight-neighbor adjacency. Regenerating this fixture requires the gallery CSV. Running the Compute correctness suite needs only the JSON.
