# 1. Make the shared foundation easy to deploy

The gallery, tutorial, and use-case demos now use the optional `@urban-toolkit/autk-db/vite` integration. Its generated bundle URLs follow the build base. Urban Chronicles starts DuckDB with its overview. The analysis below records the original failure and the earlier lazy-load comparison. [Current initializer](../../usecases/src/shared/duckdb.ts)

[Takeaways](AUTARK-TAKEAWAYS.md) · [Usage measurements](AUTARK-USAGE.md#measured-use) · [Next — coordination](02-COORDINATION.md)

**Decision.** Keep direct package imports and lazy loading viable. Make it possible to build a page, deploy it under a prefix and open a real database with the same asset configuration. Test the umbrella import as a separate consumer choice.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Urbane, Pulse and Shadows failed to start DuckDB in the original production preview | Application implementation issue · observed deployment failure | The original build emitted assets under `assets/taxivis-db/`, while three callers relied on the documented sibling-file default. The examples now use the Vite plugin and pass the generated URLs through `duckdbBundles`. |
| Consumers have to coordinate asset emission with loader configuration | Library usability gap | The package now includes an opt-in Vite plugin and a deployment recipe. Other builds can specify the asset directory or URLs explicitly. |
| Direct and umbrella imports need comparable published-package checks | Library verification work | CI checks type and runtime identity, then compares query results, initial JS size, and load timings for the three import styles in Chrome. |

## What the five applications tell us

The five apps all use core, DB, map, plot and UI. A developer can take geometry returned by DB, visualize it, react to a pick and persist a view without introducing a new service for each operation. The benefit rests on a few specific agreements.

| Agreement | Example | What to protect |
| --- | --- | --- |
| Core data and selection types work across packages | [TaxiVis](../../usecases/src/taxivis/selection.ts) edits the same selection that [DB](../../autk-db/src/selection-sql.ts) reads. | Compile a consumer against built declarations and verify selected IDs. |
| Database startup and data reads have separate lifetimes | [Chronicles](../../usecases/src/urban-chronicles/main.ts) initializes DB while loading its overview. | Verify the worker starts on the overview and that parcel partitions load only when needed. |
| Specialized compute stays optional | [Urbane](../../usecases/src/urbane/src/compute-score.ts) needs GPU compute. Pulse draws a WebGPU map without importing compute. | Detect new transitive dependencies in initial bundles. |
| State is usable outside a DOM | [UI](../../autk-ui/src/index.ts) exposes codecs and linked state separately from [DOM controls](../../autk-ui/src/dom.ts). | Keep state imports usable in a headless test. |

The [controlled build comparison](PAPER-APPS.md#production-javascript-and-two-controlled-build-comparisons) measured a 142,865-byte increase in initial gzipped JS when Chronicles imported DB eagerly. Deferring Shadows' reference implementation saved only 10,667 bytes. These are whole-page differences. Neither experiment estimates the download cost of WASM or data.

## The deployment failure worth fixing first

The original Vite build emitted worker and WASM files under `assets/taxivis-db/`. TaxiVis and Chronicles passed an explicit base. In the production preview, the [default resolver](../../autk-db/src/duckdb-browser.ts) looked beside the importing chunk for Urbane, Pulse and Shadows. A temporary path rewrite restored all three. A page showing a canvas could still have a failed data pipeline.

**Manual hosting example.** A host that knows its absolute deployment base can configure the existing loader today. The base must identify the application root directory, including its trailing slash, even if the current page lives several directories deeper.

```ts
export async function openStudyDb(appRoot: URL) {
  if (!appRoot.pathname.endsWith('/')) throw new Error('Expected a directory URL')
  const { AutkDb } = await import('@urban-toolkit/autk-db')
  const db = new AutkDb()
  try {
    await db.init({ assetBaseUrl: new URL('assets/autark-db/', appRoot).href })
    return db
  } catch (error) {
    await db.destroy()
    throw error
  }
}
```

The caller owns the returned DB and should await `destroy()` on teardown. A production-only path should be supplied only in builds that emit those assets. Verify the development server separately.

## Vite integration

Register the plugin in the Vite config.

```ts
import { defineConfig } from 'vite'
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite'

export default defineConfig({ plugins: [autarkDbAssets()] })
```

Use the generated bundle URLs at database startup.

```ts
import { AutkDb } from '@urban-toolkit/autk-db'
import { duckdbBundles } from 'virtual:autark-db-assets'

const db = new AutkDb()
await db.init({ duckdbBundles })
```

The plugin uses assets shipped with the installed package and follows Vite's deployment base. Existing configurations can continue to use the default lookup, `assetBaseUrl`, or custom bundle URLs. [Setup guide](../../autk-db/README.md#self-host-duckdb-assets-with-vite)

## Implementation roadmap

| Status | Work | Evidence or acceptance |
| --- | --- | --- |
| Complete | Standardize asset loading in gallery, tutorial and use cases | Chrome exercised each example site under a nested base. All six DB-backed use cases opened. The packed plugin also initialized DuckDB in development and in builds with nested and relative bases. |
| Complete | Protect package compatibility and emitted assets | The build test verifies one worker and WASM pair per supported variant and checks the generated URLs. The isolated npm and pnpm consumer suites verify published outputs and direct and umbrella runtime identity. |
| Complete | Automate a built-page database smoke test in CI | GitHub CI passed the Chrome smoke test using packed artifacts under `/autark-ci/`. The query `SELECT 42 AS answer` returned 42, and requests for the emitted worker and WASM succeeded. [CI run](https://github.com/urban-toolkit/autark/actions/runs/49891067606/job/153779069537#step:10:1) |
| Complete | Compare direct, subpath and umbrella browser imports | All six eager and deferred fixtures passed in CI. DuckDB was present in the initial static JS for eager imports and loaded on demand for deferred imports. CI reported gzipped initial JS, page load time and first query time for every fixture. [Browser fixture](../../.github/scripts/test-package-vite-browser.mjs) |

## Optional regression coverage

The deployment work is complete. These checks would provide additional coverage for the examples and shared APIs.

- Assert that the Chronicles overview starts DuckDB before fetching any parcel Parquet partitions, then verify that opening a block triggers its query.
- Add a build assertion that Urban Pulse's initial JavaScript excludes `autk-compute`. The current build measurements report package membership, and the packed browser check asserts the DuckDB import boundary.
- If the package boundary needs its own regression fixture, pass a public `NamedSelection` from packed core into packed DB's `selectionSql` and compare returned IDs. The existing selection SQL tests already cover query correctness, and the isolated consumer checks cover package identity and Node imports.

Run the packed browser comparison locally with installed Chrome.

```sh
make build
npm run pack:packages
npm run test:packages -- --vite-browser
```

Initial JS size sums the gzip size of each statically imported chunk once. It excludes WASM, worker assets and dynamic chunks. Page load and query timings are diagnostic observations from one run and can vary between runners.

The GitHub CI run for `039baff1` measured about 201 KB of gzipped initial JS for the eager direct and subpath imports and 246 KB for the eager root umbrella import. All three deferred imports shipped about 2 KB of gzipped initial JS and loaded DuckDB code and assets for the first query. All six fixtures returned the same result. [CI measurements](https://github.com/urban-toolkit/autark/actions/runs/49891067606/job/153779069537#step:10:1)
