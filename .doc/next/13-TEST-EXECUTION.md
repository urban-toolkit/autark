# 13. How Autark decides which tests to run

December 23, 2026 · [Testing guide](../../test/README.md) · [Original audit and five phases](13-TEST-SUITE.md) · [Release checklist](../NPM-RELEASE.md)

**During development, check the smallest area that can reveal a regression.** Use the [local development profiles](../../test/README.md#local-development) for incremental feedback. Each worktree tracks iteration and task checks separately. The integration selector and push checks remain independent of both checkpoints.

```sh
npm run test:dev -- --plan
npm run test:dev
npm run test:task
npm run test:plan -- --base=origin/main
```

For broader impact, preview with `npm run test:plan` and run with `npm run test:affected`. The default compares the working tree with HEAD, including untracked files. Use `--base=origin/main` to include committed branch work since the common ancestor. The broader commands also accept `--staged` to select paths from the index. The selected tests always run against the working tree. No local commit hook is installed.

## Before a push

Install the [Git hook](../../test/check/pre-push) once with `npm run hooks:install`. It runs the [same verification](../../test/check/verify.mjs) as GitHub Actions in a temporary checkout of the proposed revision. The three commands are `npm run check:pr`, `npm run check:main` and `npm run check:release`. See [the local verification guide](../../test/README.md#verify-before-pushing) for destination selection, tool setup, caching and failures. GitHub still verifies the actual revision independently.

## Who decides?

1. Test authors choose a directory and suffix. The [catalog](../../test/catalog.mjs) maps the path to one group and environment.
2. The [selector](../../test/impact.mjs) reads the diff, accounts for both sides of moves and combines owners, consumers and integration boundaries. It checks application imports, test paths and explicit rules for assets, shared infrastructure and large datasets.
3. The [planner](../../test/affected.mjs) records the changed paths, reasons, build order, package-check decision and test files in `.cache/tests/plan.json`. Overlapping reasons select a file once. A missing base, shared infrastructure or an unclassified change can trigger the entire suite.
4. The [runner](../../test/run.mjs) sends the selected files to Vitest Node, Vitest Browser and Playwright. CI rechecks the planned SHA and file selection before an affected run. The [report checks](../../test/results.mjs) reject missing files, empty required runs, failed, skipped or unfinished cases and flaky Playwright results.

### Examples from this checkout

| Single change | Correctness files | What matters |
| --- | ---: | --- |
| One existing unit test | 1 | Direct feedback on that test |
| Urbane application logic outside the city import | 27 | Urbane and shared workflows, including controls shared with Shadows |
| Plot implementation | 161 | Plot, consumers, linked selections, Gallery and Tutorial |
| Core CRS implementation | 376 | Shared coordinates across the toolkit |
| Ordinary Markdown report in `.doc/next/` | 0 | Documentation only. Package READMEs have executable contracts and separate rules. |

The selection is conservative and file-based. New consumers, dynamic imports and data dependencies may need a new rule and a [selector test](../../test/vitest/node/unit/impact.test.mjs). Replaying the paths of 50 first-parent commits ending at `ca1ccba4` against this inventory selected all files 36 times, a subset 11 times and no files three times. Historical paths can trigger the unknown-path fallback. This exercise measured selection size only.

### Did the smaller run catch a real change in behavior?

In a disposable copy, the [Urbane impact rule](../../usecases/src/urbane/src/compute-impact.ts) was changed from `>` to `>=`. That change incorrectly classified a gain of exactly one percentage point as significant. Both runs used the same modified source and built packages.

| Scope | Files | Cases | Failures | Local runner time |
| --- | ---: | ---: | ---: | ---: |
| Affected Urbane checks | 27 | 102 | 3 | 16.8 s |
| All regular application checks | 97 | 567 | 3 | 43.5 s |

The same three assertions failed in both runs. They cover classification, map colors and the road impact interface. Restoring the strict comparison made all 102 selected cases pass. The broader comparison used `test:fast`, `test:browser` and `test:webgpu` filtered to `usecases/`. Timings exclude installation and builds. This single experiment demonstrates detection for one boundary condition. Estimating CI savings and missed regressions requires more paired runs.

## What starts CI?

The [workflow](../../.github/workflows/ci.yml) below describes this branch. The previous fixed policy would have selected 237 of the 370 correctness files present after phase 2. The new policy can include browser and WebGPU checks previously absent from that job.

| Event | Checks |
| --- | --- |
| Feature branch push without a PR to main | The local hook runs the PR profile. GitHub Actions waits for a PR to main. |
| PR opened, reopened or updated against main | Compare with the PR base. Run selected tests and package checks when indicated. Superseded PR runs can be canceled. |
| Ordinary push to main | Compare with a successful main ancestor among the last 20 successful pushes. Add every Node and UI test plus installed-package checks. Use all correctness files if no baseline is available. |
| Monday at 04:17 UTC or manual dispatch | Run full correctness with coverage, the Compute release benchmark and all installed-package checks. |
| Main push with `NPM_RELEASE_ENABLED=true` | Run the same complete verification. Only this path can upload release archives after the complete profile reports success. |

CI installs dependencies before planning. Code checks include repository-wide lint, build and type checking. A documentation-only PR with an empty plan stops after planning and report upload. The package path validates and packs seven archives, checks npm consumers and Vite deployment, then checks isolated pnpm installs on Node 22.14.0. Full verification also runs the packed browser tests. CI retains selection and test reports for seven days.

### Release protection

The [resolver](../../.github/scripts/resolve-release-run.mjs) checks an eligible main push, version changes and the [required job steps](../../.github/scripts/release.mjs) for the exact SHA, workflow run and attempt. Staging and finalization use those verified archives and check their integrity. A green selective run, a scheduled run or a rerun missing any required step cannot supply a release. The CI workflow itself never publishes.

## What does a full run cover?

| Group | Files | Examples |
| --- | ---: | --- |
| Unit | 171 | Pure logic, public methods, error handling |
| Integration | 51 | DuckDB, release rules and cross-package contracts |
| Large | 8 | City imports, package fixtures and GPU road picking |
| Browser | 95 | DOM, accessibility, interactions and visual references |
| WebGPU | 47 | Numerical accuracy, rendering and identity across views |
| End-to-end | 4 | 21 Gallery scenarios and seven built tutorial pages |

`npm test` builds and runs the 229 Node files. `npm run test:fast` runs 222 regular Node files with existing builds. `npm run test:full` exercises all 376 correctness files. `npm run test:coverage` adds V8 measurements. The 13 benchmarks, isolated package installs and the Urban Pulse Python tests are separate. CI's Compute benchmark exercises 16 algorithms at two input sizes. Timing varies by device and is reported without a global speed threshold.

See the [report guide](../../test/README.md#interpret-the-reports) for source coverage limits. A passing GPU pixel check and a numerical reference comparison provide evidence that a line count cannot capture.

### Local verification on December 23

The isolated release profile ran 376 correctness files. All 3,528 cases passed with zero skips. The four runners took 9 minutes 50 seconds in total with coverage enabled, excluding setup, builds, report merging, the release benchmark and package checks.

| Runner | Passed | Time |
| --- | ---: | ---: |
| Vitest Node | 2,518 | 124 s |
| Vitest Browser | 847 | 206 s |
| Playwright UI | 135 | 22 s |
| Playwright end-to-end | 28 | 238 s |

Combined V8 coverage reached 30,124 of 36,137 executable TypeScript lines (83.4%). Individual package coverage ranged from 93.6% to 100%. Application coverage was 65.8% and Gallery coverage was 38.6%. These figures exclude unassigned bundle execution and shader instructions.

In a disposable checkout, a change to the pre-push test selected one file through the Git hook. The same change selected 242 files under the main profile. All 2,689 cases passed, along with npm and pnpm installation checks. Subsequent targeted runs covered the release flag, failure reports and the tutorial map timeout. These separate checks are excluded from the coverage totals. CI scheduling, runner availability and publication remain unverified on GitHub.
