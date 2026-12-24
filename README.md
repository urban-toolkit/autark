<div align="center">
  <img src="./.doc/images/logo.svg" alt="Autark Logo" height="120" />

  <h1>Autark</h1>

  <p><strong>Urban visual analytics. All in the browser.</strong></p>

  <p>
    <a href="https://autarkjs.org/">Website</a> ·
    <a href="https://autarkjs.org/introduction.html">Docs</a> ·
    <a href="https://autarkjs.org/gallery/">Examples</a> ·
    <a href="https://autarkjs.org/demo-apps/">Demo Apps</a> ·
    <a href="https://arxiv.org/abs/2604.20759">Paper</a>
  </p>
</div>
<br>

<p align="center">
  <img src="./.doc/images/nit.png" alt="Autark terrain rendering in Niterói" width="600" style="border-radius: 12px;" />
</p>

<p align="justify">
Autark provides a client-side platform for implementing urban visual analytics software, including WebGPU-accelerated terrain rendering for visualizing elevation-aware urban scenes. It supports loading, storing, querying, joining, and exporting physical and thematic urban data using standard formats such as OpenStreetMap, GeoJSON, and GeoTIFF. By using GPU acceleration, Autark enables sophisticated urban analyses such as shadow and visibility analysis, as well as classic machine learning algorithms such as regression and clustering. Finally, it provides a collection of interactive plots and 2D, 3D, and terrain-aware maps for visualizing urban data.
</p>

[Next release and migration guide](.doc/RELEASE-NEXT.md) · [Testing guide](test/README.md) · [Case studies](usecases/README.md)

Choose a package to see its installation instructions, quick start and API contracts.

| Package | Use it to |
| --- | --- |
| [autk](autk/README.md) | Import the full toolkit and compose map controls with UI. |
| [autk-core](autk-core/README.md) | Identify features, transform coordinates, resolve geometry and evaluate filters. |
| [autk-db](autk-db/README.md) | Load spatial data, join layers and query a DuckDB workspace. |
| [autk-compute](autk-compute/README.md) | Fit models, compose GPU computations, measure visibility and trace rays. |
| [autk-map](autk-map/README.md) | Draw and explore vector layers, imagery and terrain in WebGPU. |
| [autk-plot](autk-plot/README.md) | Transform data, draw D3 charts and link selections to source features. |
| [autk-ui](autk-ui/README.md) | Build responsive workspaces, share URL state and coordinate views. |

## Installation

Autark packages are available on npm. Install the complete package when you want the full toolkit:

```bash
npm install @urban-toolkit/autk
```

Or install individual modules when you only need part of the toolkit:

```bash
npm install @urban-toolkit/autk-core
npm install @urban-toolkit/autk-db
npm install @urban-toolkit/autk-compute
npm install @urban-toolkit/autk-plot
npm install @urban-toolkit/autk-map
npm install @urban-toolkit/autk-ui
```

All packages support ESM imports, CommonJS requires (Node.js 22.14+), and browser-script UMD builds. DB, Map, Plot and Compute share Core. UI has no runtime dependencies.

### Web apps and notebooks

In an npm-based web app, import from the package as usual:

```js
import { AutkMap } from '@urban-toolkit/autk-map';
```

For a browser notebook without a build step, use a versioned ES module URL. In [anywidget](https://anywidget.dev/en/getting-started/), put this import in the widget's `_esm` JavaScript:

```js
import { AutkMap } from 'https://esm.sh/@urban-toolkit/autk-map@4.1.1';
```

In an Observable notebook, use the same URL with a dynamic import in a cell:

```js
AutkMap = (await import('https://esm.sh/@urban-toolkit/autk-map@4.1.1')).AutkMap
```

Autark runs in the notebook's browser, not the Python kernel. Maps and GPU computation need WebGPU in that browser. If you use `AutkDb`, the host must also allow its web worker and WebAssembly assets to load. The versioned URLs above point to npm releases, not unreleased changes on `main`.

## Development

### Dependencies

Development and CI use Node.js 26.11.1 and npm 12.2.0. Use those versions to reproduce CI and release checks. With nvm, run the following from the repository root:

```bash
nvm install
nvm use
npm install --global npm@12.2.0
npm ci
```

The root `package-lock.json` is versioned. Use `npm install` only when intentionally updating dependencies, and include the resulting lockfile changes. npm 12 blocks dependency install scripts by default; the root `allowScripts` field explicitly approves the pinned esbuild and fsevents build scripts. Review these approvals when updating those packages.

ESLint and its configuration dependencies live at the workspace root. Package development dependencies cover their own build, format, documentation, and type requirements; earcut supplies its own types.

TypeScript remains on the latest 6.0 release: TypeDoc and `typescript-eslint` currently declare peer support for TypeScript 6, not 7. Keep this compatibility constraint when refreshing dependencies; do not bypass it with `--force` or `--legacy-peer-deps`. Internal `@urban-toolkit/autk-*` dependency versions remain coordinated with the workspace release.

We also use GNU Make to automate the build process. To install it, please use one of the following commands (we recommend using the package manager [Chocolatey](https://chocolatey.org/) on Windows):

```bash
# Windows
choco install make

# macOS
xcode-select --install

# Debian/Ubuntu
sudo apt-get install build-essential
```

### Tests and verification

Run `npm run hooks:install` once per clone. The [pre-push check](test/README.md#verify-before-pushing) verifies each outgoing revision in a temporary checkout before Git sends it. Use `npm run check:pr`, `npm run check:main` or `npm run check:release` to run the corresponding GitHub Actions checks locally.

Use `npm run test:dev` between batches of edits and `npm run test:task` when the task is complete. Each command tracks its own successful checks in this worktree. See the [testing guide](test/README.md#local-development) for selection rules, cache behavior and limits. With current package builds, use `npm run test:fast` for regular Node checks, `npm run test:full` for all correctness groups or `npm run test:coverage` to include browser and Node coverage.

Run from the repository root:

```bash
npm run test:dev -- --plan   # preview the next iteration
npm run test:dev             # test the latest edits
npm run test:task            # check the accumulated task and relevant types
npm run test:plan           # explain the checks selected from local Git changes
npm run test:affected       # build prerequisites and run those checks
npm test                    # build packages, then run Vitest in Node
npm test -- autk-core/test   # build packages, then test one package
make verify                 # lint, build, tests, typecheck and package validation
make package-validate       # build and validate publishable artifacts
npm run pack:packages       # produce local tarballs; never publishes
npm run test:packages       # test combined and independent nested npm installs
npm run test:packages -- --pnpm    # repeat with non-hoisted pnpm (requires pnpm)
npm run test:packages -- --browser # real ESM/UMD browser, WASM/worker and GPU checks
```

Both `npm test` and `make test` build all publishable workspace packages first, in dependency order. The Node suite resolves cross-package imports through published exports. Package-internal unit tests may import source directly. `make verify` and CI share one build between tests and typechecking. Run these entry points rather than invoking Vitest directly when package outputs may be missing or stale.

Package validation rejects mismatched internal dependency versions, local dependency references, and relative `from` references in packed TypeScript declarations that escape the package directory. Published types must reference shared core APIs through `@urban-toolkit/autk-core`, not workspace source paths. Isolated consumer checks install all seven tarballs outside the repository and each package independently, typecheck ESM/CommonJS without `skipLibCheck`, verify mixed-format runtime identity and real Node DB startup/ingestion, and bundle browser imports, including the umbrella subpaths. CI also uses non-hoisted pnpm on the minimum consumer Node version. Run the optional browser package check before releases to exercise packed UMD and ESM artifacts with real workers, WASM, and WebGPU.

Use the Node and npm versions specified in `package.json`. The Node integration suite loads the DuckDB spatial extension. Local development, pull requests, main pushes and manual CI runs share one test selection policy. The separate [Verify npm release](.github/workflows/verify-release.yml) workflow runs on explicit dispatch and includes full correctness, coverage and the Compute release benchmark. See the [execution policy](test/EXECUTION.md) for triggers and fallbacks. For browser work, use `npm run test:browser` for DOM and UI checks, `npm run test:webgpu` for hardware-backed tests and `npm run test:e2e` for the Gallery and tutorial. The [testing guide](test/README.md) explains which folders each command uses and how to run a single test.

### Building and Running

After installing Node.js and GNU Make, run the following command from the project's root folder:

```bash
make dev
```

This command starts a development server for the default `gallery` examples folder. You can also use dedicated shortcuts for each examples workspace, or specify the workspace with `APP` and a specific file with `OPEN`:

```bash
# Run the gallery index
make gallery

# Run the usecases index
make usecases

# Run the gallery with a specific example
make dev APP=gallery OPEN=/src/autk-plot/map-d3-table.html

# Run the usecases workspace (case studies)
make dev APP=usecases OPEN=/src/urbane/main.html
```

See [usecases/README.md](usecases/README.md) for case-study architecture, analytical limitations and browser validation steps.

### Development Workflow

The `Makefile` provides several commands to help with the development process:

| Command | Description |
| :--- | :--- |
| `make lint` | Runs ESLint. |
| `make test` | Builds package outputs, then runs Vitest. |
| `make typecheck` | Builds package outputs, then typechecks all workspaces. |
| `make build` | Builds the publishable packages and the `autk` umbrella package. |
| `make verify` | Runs lint, build, tests, typecheck and package validation, sharing one build. |
| `make package-validate` | Builds packages and validates the publishable npm artifacts. |
| `make docs` | Generates TypeDoc under `.cache/typedoc/<package>/`. |
| `make clean` | Removes `node_modules` and build artifacts, preserving the root lockfile. |

### Releases

Releases are disabled by default. CI only builds, tests and uploads tarballs; it cannot publish. See [the release procedure](.doc/NPM-RELEASE.md) for GitHub environment setup, stage-only npm Trusted Publishers, 2FA approval, recovery and Git tag finalization. The coordinated 4.0.0 release is public on npm and includes PR #114's GPU error handling. Its package integrity/provenance and six Git tags match the tested release commit. Migration notes are in [.doc/RELEASE-4.0.0.md](.doc/RELEASE-4.0.0.md). The coordinated 4.1.0 release is also public on npm; its verification and API/rendering migrations are documented in [.doc/RELEASE-4.1.0.md](.doc/RELEASE-4.1.0.md). Every npm release must also have a corresponding GitHub Release marked Latest, created by finalization after verifying the published packages and Git tags.

## Notes

Autark requires WebGPU. Please make sure it is enabled in your browser. In Chrome or Edge (v113+), it is enabled by default. In Firefox, WebGPU is only available in Nightly builds and must be explicitly enabled:

  1. Download and install [Firefox Nightly](https://www.mozilla.org/en-US/firefox/channel/desktop/#nightly).
  2. Visit `about:config`.
  3. Set `dom.webgpu.enabled` to `true`.
  4. (Optional) You may also need to enable `gfx.webgpu.enabled` and `gfx.webgpu.force-enabled`.
  5. Restart Firefox.

## Documentation

- [Getting Started](https://autarkjs.org/introduction.html)
- [Examples Gallery](https://autarkjs.org/gallery/)
- [Demo Apps](https://autarkjs.org/demo-apps/)

## License and acknowledgements

Autark is licensed under the [MIT License](LICENSE). Copyright (c) 2026 Autark.
Third-party dependencies, datasets, imagery, and other third-party assets remain subject to their respective licenses and attribution requirements.

Autark is developed by a team of researchers from UFF, FGV, NYU, and UIC.

<p>
  <img src=".doc/images/uff.svg" alt="UFF" height="36">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src=".doc/images/fgv.svg" alt="FGV" height="22">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src=".doc/images/nyu.svg" alt="NYU" height="38">
  &nbsp;&nbsp;&nbsp;&nbsp;
  <img src=".doc/images/uic.svg" alt="UIC" height="36">
</p>

Autark is part of [OSCUR](https://oscur.org/), the Open-Source Cyberinfrastructure for Urban Computing project, supported by the National Science Foundation under Awards [#2411221](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411221), [#2411222](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411222), and [#2411223](https://www.nsf.gov/awardsearch/show-award/?AWD_ID=2411223), with additional support from CNPq and FAPERJ. Any opinions, findings, and conclusions or recommendations expressed in this material are those of the authors and do not necessarily reflect the views of the National Science Foundation or other funding agencies.

<a href="https://oscur.org/"><img src=".doc/images/oscur-logo-gray.png" alt="OSCUR: Open-Source Cyberinfrastructure for Urban Computing" width="220"></a>
