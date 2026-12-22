# 1. Package foundation and browser deployment

Urbane, Urban Pulse and Shadows could display a page in the production preview and still fail on the first database query. TaxiVis and Urban Chronicles worked in the same build. The difference came down to where each application expected to find two files.

DuckDB runs in a browser worker and loads a WebAssembly module. The production build placed both under `assets/taxivis-db/`. Two apps supplied that directory explicitly. The other three used the default lookup beside the JavaScript file that opened the database. The development server had hidden the mismatch.

## What changed for applications

The optional `autarkDbAssets()` plugin lets Vite generate the URLs that `AutkDb` uses at startup. The [plugin](../../autk-db/vite.mjs) takes the files from the installed package, serves them during development and emits them with the production build. The [shared initializer](../../usecases/src/shared/duckdb.ts) passes those URLs to the database. All five applications can now share that setup, even when their pages live at different depths.

This also separates two decisions that used to appear together in the setup code. The build determines **where the files live**. Each application decides **when to start DuckDB**. Urban Chronicles starts the database with its overview and waits to fetch parcel data until the user needs it. An app with an optional analysis panel can defer startup until the panel opens.

## Deploy under a prefix

For a site published at `/city/`, install `@urban-toolkit/autk-db` and set the deployment base once in `vite.config.ts`.

```ts
import { defineConfig } from 'vite'
import { autarkDbAssets } from '@urban-toolkit/autk-db/vite'

export default defineConfig({
  base: '/city/',
  plugins: [autarkDbAssets()],
})
```

If the site moves to a different directory, update the build base once. Every page can keep the same database initializer. For TypeScript, add `/// <reference types="@urban-toolkit/autk-db/vite/client" />` to `vite-env.d.ts`.

## Check the deployed page with a real query

The virtual module below contains the generated URLs. The dynamic import defers loading the database code until `checkDatabase()` runs.

```ts
import { duckdbBundles } from 'virtual:autark-db-assets'

export async function checkDatabase() {
  const { AutkDb } = await import('@urban-toolkit/autk-db')
  const db = new AutkDb()
  try {
    await db.init({ duckdbBundles })
    return await db.rawQuery({
      query: 'SELECT 42 AS answer',
      output: { type: 'RETURN_OBJECT' },
    })
  } finally {
    await db.destroy()
  }
}
```

A row with `answer` equal to `42` verifies that the worker started and DuckDB executed SQL. This small check also isolates deployment problems from issues in a dataset. In an interactive app, reuse the initialized database across queries and call `destroy()` on teardown.

## What existing projects can keep

Projects that already host their own files can keep using `assetBaseUrl` or explicit `duckdbBundles`. Direct package imports, the `@urban-toolkit/autk/db` subpath and the umbrella package remain available. The [browser checks](../../.github/scripts/test-package-vite-browser.mjs) exercise all three import styles with eager and deferred startup against packed packages.

[Next — How views agree on a feature](02-COORDINATION.md)
