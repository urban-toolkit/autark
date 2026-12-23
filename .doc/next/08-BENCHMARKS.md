# 8. Measure what changes for an application author

[Implemented changes](../RELEASE-NEXT.md) · [Test execution policy](../../test/EXECUTION.md)

**Decision.** Use five independent application tasks as a regression suite for proposed library features. For every trial, pair an analytical result with an engineering measure. First establish that the right objects, quantities and interactions survived. Then assess the work saved and the execution cost.

## Finding ownership

The first two findings describe the original application study. Rerun the scenarios against the current build before reporting a regression.

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Three built pages fail DuckDB startup | Application implementation issue · observed deployment failure | Verify the [Vite plugin](../../autk-db/README.md#self-host-duckdb-assets-with-vite) on deployed pages. |
| Urbane's road-highlight check calls `beginImpact` without its baseline layers | Application implementation issue · test fixture | Load the required layers in the fixture. The prior test passed with those layers supplied. |
| Tests lack paired measures of app authoring effort and analytical parity | Verification work | Keep the harness in the use-case test workspace. Use it to evaluate package and app changes. |

## What the baseline can establish

The original inventory covers 79 app TypeScript files and 18,176 lines. The [API appendix](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/.doc/next/PAPER-APP-API.md) traces runtime imports and resolved class or interface methods. A single free function can implement an important operation without adding a method count. A wrapper can also make calls disappear from the inventory. Counting fewer calls alone would reward moving code into another file.

The [earlier run](https://github.com/urban-toolkit/autark/blob/ca1ccba498b20f6fe8649ed962f93513365328dd/.doc/next/PAPER-APPS.md#automated-evidence) reported 232 passing Vitest tests and 267 browser checks across the wider workspace. Three production pages failed to resolve worker assets and one of seven targeted WebGPU modules failed with a missing layer fixture. Keep these failures visible as separate baseline conditions. A temporary routing workaround or adjusted fixture is a distinct configuration.

## Five benchmark specifications

| Task and first fixture | Controlled action | Correctness oracle | Measurements |
| --- | --- | --- | --- |
| **TaxiVis** · [selection tests](../../usecases/test/vitest/node/unit/taxivis-selection.test.ts) | Draw A → B, constrain time, apply a fare bin and scatter range, reopen and resize. | Compare full trip IDs, histogram and series counts, endpoint roles and restored ranges. Exclude random preview dot order. | Query count, retained region tables, latency to final view, handwritten SQL and scale conversions. |
| **Urbane** · [sky impact fixture](../../usecases/test/vitest/browser/integration/urbane/urbane-sky-impact.webgpu.ts) | Select one site, replace a block, return to baseline and compare the same road samples. | Stable site and road keys, original mesh elevations and hit ratios in legacy mode. New coverage must match known pixel counts. | Pipeline setup, readback, peak buffers, number of external SVG reads and duplicate height parsers. |
| **Urban Pulse** · [brush pipeline](../../usecases/test/vitest/browser/integration/urban-pulse-brush-pipeline.browser.ts) | Reorder results, brush zero matches, clear, then request 09, 10 and 11 while 09 is held. | Empty versus cleared remain distinct. No city receives the other city's raster. Apply 11 only and restore the original pulse keys. | Executed versus displayed bins, stale writes, scratch layers and key conversion functions. |
| **Chronicles** · [lot filters](../../usecases/test/vitest/node/unit/urban-chronicles-lot-filters.test.ts) | Filter a mixed block, page and sort the matrix, reopen it and change chart width. | Correct location membership, unchanged parent aggregate, same selected lot-year and symlog data range. | Overview JS, time to first detail, geometry shard requests, scale reconstruction and DOM reads. |
| **Shadows** · [depth benchmark](../../usecases/test/vitest/browser/benchmarks/shadows/shadow-profiler-benchmark.webgpu.ts) | Repeat fixed sunlight directions, edit geometry, invalidate the scene and rerun. | Compare statuses by receiver and surface type. Verify unchanged depth classifications for resource-only work. Track disagreement with reference rays separately. | Device and pipeline creations, uploads, readback, explicit allocation bytes, total time and estimated parts. |

### A concrete first experiment

Use Pulse rows `[nyc:7, sf:7]` and a second view ordered `[sf:7, nyc:7]`. Select the first map row. The expected result is position 1 in the second view. Remove `nyc:7` from that view. Its highlight must be empty. Restore the original result set and verify the highlight returns to the saved key. Use the [session index](../../autk-core/README.md#quick-start) to resolve the selection. Enrich the source before creating the second view and use session IDs larger than either array's length.

Independently test the same primitive in Chronicles. Keep the source collection fixed, sort its rendered rows and change pages. Verify that selection follows the source row and year, even when the row is off the current page. A successful second pilot establishes reuse across two identity models.

## Proposed harness interface

Keep this interface in the test workspace. A benchmark harness does not need to become a public runtime package. Each case owns a setup routine, a timed action that resolves only when the result is visible, a semantic check and cleanup.

```ts
interface Trial<S, R> {
  id: string
  prepare(): Promise<S>
  act(state: S): Promise<R>
  check(result: R): void
  dispose(state: S): Promise<void>
}

export async function measure<S, R>(trial: Trial<S, R>) {
  const state = await trial.prepare()
  try {
    const start = performance.now()
    const result = await trial.act(state)
    const elapsedMs = performance.now() - start
    trial.check(result)
    return { id: trial.id, elapsedMs }
  } finally {
    await trial.dispose(state)
  }
}
```

This sketch times an interaction. To measure startup, include navigation and initialization in `act`. For GPU work, wait for the result or readback. A timer around queue submission alone measures CPU submission. The outer runner must store setup, assertion, timeout and disposal failures, even when there is no valid timing. Preserve the primary error if cleanup also fails.

**Current baseline example.** The existing generator prints source counts, package membership, the distance illustration and controlled import variants. Run it after building packages.

```sh
node usecases/scripts/study-paper-apps.mjs > /tmp/autark-study.json
node usecases/scripts/study-paper-apps.mjs --markdown > /tmp/autark-api.md
git show ca1ccba4:.doc/next/PAPER-APP-API.md | diff -u - /tmp/autark-api.md
```

## How to compare implementations

1. **Freeze the task.** Record commit, package versions, input hashes, prepared data path, browser version, adapter, machine, viewport, camera, random seed where available and expected outputs. Use identical fixtures for both branches. Distinguish prepared local data from bundled data.
2. **Separate correctness and speed.** Require exact stable IDs and counts for equivalent queries. Define numeric tolerances before comparing floating-point outputs. For intentional changes such as a different measurement CRS, compare to an independent reference and enumerate changes from the previous definition.
3. **Run paired trials.** Alternate baseline and candidate order. Use new profiles for cold starts and an initialized session for warm interactions. Start with a small diagnostic run. For tail estimates, target at least 100 observations per configuration, preserve raw values and flag small samples. Report p50, p95, repetitions, failures and paired differences. Distinguish explicit allocation estimates from measured peak GPU memory.
4. **Account for authoring work.** Measure production app code removed and library code added separately. Count app-owned translation functions, duplicated formulas and dependencies on private markup. Report test and documentation changes alongside migration time. If claiming faster development, give multiple developers equivalent tasks and counterbalance version order to reduce learning effects.
5. **Make a decision.** Accept a refactor when the results match and independent consumers remove demonstrable responsibility without an unacceptable regression. Set a performance budget per task after measuring baseline variability. Keep a recipe when the only gain is relocating a short helper.

## Implementation roadmap

- **First patch.** Add the Pulse ordering fixture and the [Chronicles matrix case](../../usecases/test/vitest/browser/integration/urban-chronicles-matrix.browser.ts). Store expected keys and years with each fixture. Add a small runner with machine-readable success and failure records.
- **Second patch.** Cover the built pages under a nested deployment prefix. Keep startup and interaction suites separate. Repair the [road-highlight fixture](../../usecases/test/vitest/browser/integration/urbane/urbane-road-highlight.webgpu.ts) independently so changes in the fixture cannot masquerade as compute improvements.
- **Third patch.** Add brush, predicate and measurement cases. Run deterministic semantic tests on changes to the relevant packages. Keep larger GPU comparisons on a fixed, identified machine.
- **Release review.** Summarize observed output differences, app responsibilities removed, timing distributions, unresolved failures and migration cost. Publish the measurement procedure alongside the results. Avoid a composite score that would let a speedup conceal a correctness failure.
