# How Autark decides which tests to run

[Testing guide](README.md) · [Release checklist](../.doc/NPM-RELEASE.md)

**During development, check the smallest area that can reveal a regression.** Use the [local development profiles](README.md#local-development) for incremental feedback. Each worktree tracks iteration and task checks separately. The same selector runs during development and CI. Push checks ignore both local checkpoints.

```sh
npm run test:dev -- --plan
npm run test:dev
npm run test:task
npm run test:plan -- --base=origin/main
```

To check the entire diff, preview with `npm run test:plan` and run with `npm run test:affected`. The default compares the working tree with HEAD, including untracked files. Use `--base=origin/main` to include committed branch work since the common ancestor. These commands also accept `--staged` to select paths from the index. The selected tests always run against the working tree. No local commit hook is installed.

## Before a push

Install the [Git hook](check/pre-push) once with `npm run hooks:install`. It runs the [same verification](check/verify.mjs) as GitHub Actions in a temporary checkout of the proposed revision. The three commands are `npm run check:pr`, `npm run check:main` and `npm run check:release`. See [the local verification guide](README.md#verify-before-pushing) for destination selection, tool setup, caching and failures. GitHub still verifies the actual revision independently.

## Who decides?

1. Test authors choose a directory and suffix. The [catalog](catalog.mjs) maps the path to one group and environment.
2. The [selector](impact.mjs) reads the diff, accounts for both sides of moves and combines owners, consumers and integration boundaries. The [ownership registry](owners.mjs) connects modules to integration tests and maps application imports, fixtures and datasets to their consumers.
3. The [planner](affected.mjs) records the changed paths, reasons, build order, package-check decision and test files in `.cache/tests/plan.json`. Overlapping reasons select a file once. Unknown root inputs select the libraries, root tests and Gallery. Unknown inputs under usecases select that workspace.
4. The [runner](run.mjs) sends the selected files to Vitest Node, Vitest Browser and Playwright. CI rechecks the planned SHA and file selection before an affected run. The [report checks](results.mjs) reject missing files, empty required runs, failed, skipped or unfinished cases and flaky Playwright results.

### Example selections

| Change | Selection in development, PR and ordinary main runs |
| --- | --- |
| One existing library test | Only that file |
| Urbane application logic | Urbane tests, including Manhattan import and shared control checks |
| Shared building massing helper | Urbane and Shadows |
| Tutorial page | Tutorial tests |
| Plot implementation | Plot, its integration tests and Gallery |
| Core implementation | Core, its integration tests and Gallery |
| Map implementation and a TaxiVis edit | Map, its integration tests, Gallery and TaxiVis |
| Ordinary Markdown report in `.doc/next/` | No tests |

The selection is file-based. New consumers, dynamic imports and data dependencies may need an explicit rule and a [selector test](vitest/node/unit/impact.test.mjs). The [CLI regression test](vitest/node/unit/local.test.mjs) exercises independent local and CI plans in a temporary Git repository.

### Did the smaller run catch a real change in behavior?

In a historical experiment with an earlier selector and a disposable copy, the [Urbane impact rule](../usecases/src/urbane/src/compute-impact.ts) was changed from `>` to `>=`. That change incorrectly classified a gain of exactly one percentage point as significant. Both runs used the same modified source and built packages.

| Scope | Files | Cases | Failures | Local runner time |
| --- | ---: | ---: | ---: | ---: |
| Affected Urbane checks | 27 | 102 | 3 | 16.8 s |
| All regular application checks | 97 | 567 | 3 | 43.5 s |

The same three assertions failed in both runs. They cover classification, map colors and the road impact interface. Restoring the strict comparison made all 102 selected cases pass. The broader comparison used `test:fast`, `test:browser` and `test:webgpu` filtered to `usecases/`. Timings exclude installation and builds. This single experiment demonstrates detection for one boundary condition. Estimating CI savings and missed regressions requires more paired runs.

## What starts CI?

The [CI workflow](../.github/workflows/ci.yml) handles PRs, main pushes and manual CI runs. It has no scheduled trigger or release setting. The [release verification workflow](../.github/workflows/verify-release.yml) requires a separate manual dispatch.

| Event | Checks |
| --- | --- |
| Feature branch push without a PR to main | The local hook runs the PR profile. GitHub Actions waits for a PR to main. |
| PR opened, reopened or updated against main | Apply the shared selection to the diff from the PR base. Superseded runs can be canceled. |
| Push to main or manual CI dispatch | Apply the shared selection since the latest successful main ancestor among the last 20 successful pushes. If none is available, check the latest commit plus libraries, root tests and Gallery. An unreadable comparison blocks verification. |
| Dispatch **Verify npm release** on main with `NPM_RELEASE_ENABLED=true` | Run full correctness with coverage, the Compute release benchmark and all installed-package checks. Only this path can upload release archives after successful verification. |

CI installs dependencies before planning. Code checks include repository-wide lint, required builds and type checking for selected workspaces. A documentation-only PR with an empty plan stops after planning and report upload. The package path validates and packs seven archives, checks npm consumers and Vite deployment, then checks isolated pnpm installs on Node 22.14.0. Full verification also runs the packed browser tests. CI retains selection and test reports for seven days.

### Release protection

The [resolver](../.github/scripts/resolve-release-run.mjs) checks the workflow name and path, manual trigger, repository, main history, version changes and the [required job steps](../.github/scripts/release.mjs) for the exact SHA, workflow run and attempt. Staging and finalization use those verified archives and check their integrity. A green selective run or a rerun missing any required step cannot supply a release. The CI workflow itself never publishes.

## What does a full run cover?

The counts below describe revision `87d3668f`. Run `npm run test:inventory` to inspect the current catalog.

| Group | Files | Examples |
| --- | ---: | --- |
| Unit | 172 | Pure logic, public methods, error handling |
| Integration | 52 | DuckDB, release rules and cross-package contracts |
| Large | 8 | City imports, package fixtures and GPU road picking |
| Browser | 95 | DOM, accessibility, interactions and visual references |
| WebGPU | 49 | Numerical accuracy, rendering and identity across views |
| End-to-end | 5 | Gallery scenarios and seven built tutorial pages |

`npm test` builds and runs the 231 Node files. `npm run test:fast` runs 224 regular Node files with existing builds. `npm run test:full` exercises all 381 correctness files. `npm run test:coverage` adds V8 measurements. The 13 benchmarks, isolated package installs and the Urban Pulse Python tests are separate. CI's Compute benchmark exercises 16 algorithms at two input sizes. Timing varies by device and is reported without a global speed threshold.

See the [report guide](README.md#interpret-the-reports) for source coverage limits. A passing GPU pixel check and a numerical reference comparison provide evidence that a line count cannot capture.

### Earlier release verification on December 23, 2026

The isolated release profile ran 376 correctness files. All 3,528 cases passed with zero skips. The four runners took 9 minutes 50 seconds in total with coverage enabled, excluding setup, builds, report merging, the release benchmark and package checks.

| Runner | Passed | Time |
| --- | ---: | ---: |
| Vitest Node | 2,518 | 124 s |
| Vitest Browser | 847 | 206 s |
| Playwright UI | 135 | 22 s |
| Playwright end-to-end | 28 | 238 s |

Combined V8 coverage reached 30,124 of 36,137 executable TypeScript lines (83.4%). Individual package coverage ranged from 93.6% to 100%. Application coverage was 65.8% and Gallery coverage was 38.6%. These figures exclude unassigned bundle execution and shader instructions.

In a disposable checkout, a change to the pre-push test selected one file through the Git hook. The same change selected 242 files under the main profile. All 2,689 cases passed, along with npm and pnpm installation checks. Subsequent targeted runs covered the release flag, failure reports and the tutorial map timeout. These separate checks are excluded from the coverage totals. CI scheduling, runner availability and publication remain unverified on GitHub.
