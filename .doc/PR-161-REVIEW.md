# PR #161 · Ending a stalled DuckDB worker

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/161) · [Reviewed changes](https://github.com/urban-toolkit/autark/compare/5a1c91ba3f5a938fe0beddca63fdfe0de0add71f...5961350d9ff6c8c8e19eef96a13cc1ae09798c78) · [Earlier review](PR-REVIEW-2026-12-24.md#161--stop-unresponsive-duckdb-workers)

**Recommendation — integrate after a focused cleanup fix.** The PR solves the main hang. In Chrome, three canceled starts left three readable worker script URLs. Give the loader a way to release those URLs on cancellation, remove duplicate termination calls and add regression tests. Keep these changes together in the #161 commit. The public `init()` and `destroy()` signatures stay the same. No saved data migration is needed.

The PR was open and GitHub reported a clean merge with no check attached to head `5961350d`. A local three-way merge onto `61f912b1` (including #163, #164 and #167) also succeeded. The patch changes four files in `autk-db`, with 210 additions and 12 deletions. All experiments ran in a temporary copy.

## Why this matters

The [Gallery view score example](../gallery/src/autk-map/compute-render-osm-view-score.ts#L34-L38) registers disposal before awaiting database startup. A user can leave the view while DuckDB is still loading. On main, `destroy()` waits for startup or connection closure. If the worker never answers, the application cannot finish shutting it down.

The PR gives [initialization](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/src/db.ts#L229-L275) access to the engine before WebAssembly startup finishes. Each step races cancellation. A canceled `init()` rejects with `Database was destroyed during initialization.` A started database [sends the close request](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/src/db.ts#L355-L363) and proceeds to termination without waiting for a reply. Applications can still await `destroy()` and then start a new database.

## Verification

| Check | Observation |
| --- | --- |
| Four [new regression tests](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/test/vitest/node/unit/db-destroy-unresponsive-worker.test.ts#L59-L158) | All four missed the tests’ 100 ms deadline on local main. All four passed with the PR, including restart after a late reply. |
| Temporary merged build | `npm ci`, `make build` and `tsc --noEmit -p autk-db` passed. All 477 Node tests in 43 DB files passed. |
| Node 26.13.0, compiled package | Six scenarios, one worker exit each and no observed unhandled rejection. I withheld one outbound message at a time for instantiation, connection, the first SQL request and disconnection. The other controls were immediate destruction and a healthy session. Both started sessions returned 42 for `SELECT 42`. |
| Chrome, compiled package | Real Web Workers acknowledged receipt of `INSTANTIATE` through a separate channel and deliberately withheld the DuckDB reply. Three starts were canceled on the same instance. A subsequent healthy start with the bundled worker succeeded. |

The tests used DuckDB-Wasm `1.33.1-dev57.0`. A separate invalid-Wasm experiment timed out after 60 seconds while waiting for startup without calling `destroy()`. The explicit error control below used a worker that returned an error response. The tests do not establish automatic recovery from a worker crash. The full repository verification profiles were outside this review.

## Standards

**1. Browser cleanup remains incomplete.** The [browser loader](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/src/duckdb-browser.ts#L105-L129) revokes the bootstrap URL in `finally`. Termination can leave `instantiate()` pending indefinitely, so execution never reaches that block. The [new test](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/test/vitest/node/unit/db-destroy-unresponsive-worker.test.ts#L60-L99) stubs revocation without asserting it. The author explicitly discloses this limitation.

| Chrome case | Worker termination calls | URL revocations |
| --- | ---: | ---: |
| Three silent starts, canceled after the first request | 3 | 0 |
| Immediate cancellation before worker creation | 2 | 1 |
| Explicit startup error | 1 | 1 |
| Healthy start and shutdown | 1 | 1 |

After the healthy restart, fetching each of the three retained URLs returned a script containing `importScripts`. This establishes retention of the small bootstrap scripts. It does not establish retention of three running workers or three WebAssembly heaps.

**2. Node cancellation needs permanent coverage.** The [Node loader](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/src/duckdb-node.ts#L110-L136) handles an early exit when `onCreate` throws. The submitted tests exercise a browser loader or stubs. Add a Node regression for a canceled start before creation and one during instantiation. Check both exit and unhandled rejections, as required by the [testing rules](../AGENTS.md#testing-and-verification).

**3. Design judgment.** In [the ownership code](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/src/db.ts#L233-L266), `made` and `loadDb(options, own).then(own)` obscure when cleanup responsibility changes. Name the pending engine explicitly, centralize the cancellation error and make the loader contract clear in the mocks. Keep protection against late results.

## Spec

**One low-severity issue — duplicate termination.** The PR promises that an engine created after cancellation “is terminated at once.” It is. When creation finishes late, `own()` starts cleanup and throws. Both loaders also terminate their worker in the error path. I measured two termination calls for immediate cancellation in Chrome and Node. Node also made two calls when canceled during instantiation, as worker exit triggered startup failure. Each affected Node worker exited once. I observed no failure of the next initialization.

The four targeted behaviors passed. The PR explicitly excludes resolving a pending `rawQuery()` after destruction, handling worker error events and reclaiming the blocked browser URL. Keep query cancellation and worker crash recovery separate. The URL fix belongs with startup cleanup because each retry can retain another script.

## Acceptance criteria for integration

1. Give each startup one idempotent cleanup path reachable from cancellation and loader failure. Revoke the browser URL once on success, failure or abort, even if instantiation never settles.
2. Verify one termination per worker for early cancellation and stalled startup on both platforms. Preserve close-before-terminate ordering for a started instance.
3. Keep the late-reply and restart tests. Require `destroy()` to fulfill and the interrupted `init()` to reject with the documented error. The [deadline helper](https://github.com/urban-toolkit/autark/blob/5961350d9ff6c8c8e19eef96a13cc1ae09798c78/autk-db/test/vitest/node/unit/db-destroy-unresponsive-worker.test.ts#L43-L51) currently treats either outcome as settlement.

**Review summary.** Standards has three findings, led by browser URL retention. Spec has one finding, duplicate termination. The main shutdown fix passed all four targeted regressions.
