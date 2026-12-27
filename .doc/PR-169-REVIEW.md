# PR #169 · Touch interaction and loading feedback in Autark applications

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/169) · [Two application commits](https://github.com/urban-toolkit/autark/compare/b99d6f35a1a640087bf46a904ad9b47f74221252...7a0dd149ac2536b91fca34279db13a7393b12bfd) · [Review queue](PR-REVIEW-2026-12-24.md)

**Applied with corrections on `feat/pr-review`.** Only the two application commits were ported. [Urbane](../usecases/src/urbane/README.md#startup-and-touch-controls) uses an opt-in [Map picking policy](../autk-map/README.md#picking-and-hover). In Chrome, mouse clicks selected nothing, double-clicks selected once and taps worked in the same session. The Manhattan reload reached all 23 steps after a simulated HTTP 503. The [startup test](../usecases/test/vitest/node/unit/urbane/interactions.test.ts) covers the sequence and the [feedback test](../usecases/test/vitest/browser/integration/urbane/startup.browser.ts) covers errors.

[P13](../gallery/src/autk-plot/touch-charts.ts) shares one implementation between its lesson and standalone program. It preserves street labels and peer brushes on [cancellation](../gallery/test/vitest/browser/integration/touch-charts.browser.ts). The [gallery interactions](../gallery/test/playwright/e2e/touch.spec.ts) cover a U06 rotation and P13 scrolling after brushing. [Application settings](../usecases/test/vitest/node/unit/map-input.test.ts) preserve the distinct picking policies of Urbane and Chronicles. Touch validation used Chrome emulation.

The following review describes the original submission before those changes.

**Original recommendation — request changes.** Keep the loading feedback and two-finger navigation. P13 currently fails to compile. After a minimal identity migration, canceling a gesture on one chart still removes a selection rectangle on another. Urbane also changes mouse behavior on touch-first devices.

## Scope and integration

The open PR at `7a0dd149` contains eight commits across 42 files. Its [passing GitHub job](https://github.com/urban-toolkit/autark/actions/runs/51392476994/job/158790423088) used the earlier base `ca1ccba4`. This review tested the application changes against `feat/pr-review` at `ab259df0`.

| Commit range | Recommendation |
| --- | --- |
| `e643263d` through `f3d2a630` | Keep the corrected [#165](PR-165-REVIEW.md) already on the review branch. |
| `b99d6f35` | Skip this copy of #167. Its stable patch ID matches `a79b5a0b`. The branch has the adapted version in `61f912b1`. |
| [9bd8a701](https://github.com/urban-toolkit/autark/commit/9bd8a70152d46606510d2e69938475fa0055950c) | Port Urbane progress, error messages and interaction changes, plus Chronicles and U06 navigation. |
| [7a0dd149](https://github.com/urban-toolkit/autark/commit/7a0dd149ac2536b91fca34279db13a7393b12bfd) | Port P13 with the corrections below. |

The last two commits change 15 files (+222, −17). A three-way simulation of just these commits found one conflict, in [proposal.ts](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/ui/proposal.ts#L10-L16). Keep the current Core imports and migrated road IDs. Add `TOUCH_FIRST` to the current config import for the unmodified gesture policy. A full merge also conflicts with DB, Map, Plot and retired tests. If approved, keep the two application changes, fixes and regression tests in one #169 commit.

## Verification

I used an isolated copy with the import conflict resolved and the review branch's built libraries. The experiments below did not change application or library files in either checkout.

| Check | Observed result |
| --- | --- |
| TypeScript | Use cases passed. Gallery reported TS2305 and three TS7006 errors. Both passed after the P13 identity migration. |
| Fast Node tests for Urbane and Gallery UI examples | 83 passed across 11 files. The UI example test checks U06. P13 belongs to Plot and falls outside that test. |
| Urbane browser suite | 13 passed and one failed across 14 files. Changing the two obsolete desktop hint assertions in the temporary copy made the failing case pass. |
| Manhattan startup in Chrome | A simulated HTTP 503 on the PBF download showed the failing operation and server error. Reloading with the local dataset produced steps 1 through 23 in order and hid the overlay. |
| Urbane picking in Chrome | A small WebGPU scene used neighborhood ID zero and a road ID above 32 bits. A fine primary pointer required a mouse double-click. With a coarse primary pointer, a tap worked but a mouse double-click toggled the neighborhood twice. |
| P13 after the identity migration | At 390 × 740 CSS pixels, a vertical gesture scrolled the page 158 px. In Brush mode it selected 14 streets without scrolling. Switching back to Scroll retained the selection. Clear worked on the page and in the independently executed example source. |

Chrome used emulated touch. I checked the twist settings in [Urbane](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/map.ts#L53-L58), [Chronicles](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/chronicles/map.ts#L59-L63) and [U06](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-ui/grid-workspace.ts#L63). I did not test rotation on physical devices, run every application workflow or run the full integration profile.

## Standards

### Documented requirements

1. **P13 depends on a removed API and uses row positions as street numbers.** [The example](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.ts#L1-L25) imports `FeatureIndex` and displays `.positionsOf(ids).map((i) => i + 1)`. A reorder changes street labels. Follow the [identity rules](../AGENTS.md#feature-identity) by assigning a `streetNumber` attribute when generating the sample, indexing the shared collection with [indexFeatures](../autk-core/src/feature-identity.ts#L92-L98) and looking up that attribute by `autkId`. This resolved all four compiler errors.
2. **The lesson and runnable code are missing from the page.** The [HTML](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.html#L53-L67) and [script](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.ts#L35-L40) bypass the [shared lesson renderer](../gallery/src/example.ts#L52-L100). Chrome confirmed three charts and no learning section or source panel. Use a dedicated chart host, `runExample`, `onExampleDispose` and the [standard lesson layout](../MEMORY.md#keep-the-lesson-layout-stable).
3. **Standard controls are reimplemented.** The [page styles and buttons](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.html#L8-L64) duplicate mode controls. Use Autark UI for the segmented choice and Clear, retaining specialized chart layout as directed by [Applications and examples](../AGENTS.md#applications-and-examples).
4. **The sample lacks units.** [Generated speed and volume](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.ts#L5-L12) have no stated units. Identify the data as synthetic and define speed units and a counting interval for volume in the lesson and axes. See the [shared data model](../AGENTS.md#shared-data-model).
5. **Neither application commit adds regression tests.** Follow [Testing and verification](../AGENTS.md#testing-and-verification). Test P13 and the copied program, including cancellation across charts, reordered IDs, mode switches and Clear. Cover Urbane startup failure and reload, pointer-specific picking, guide text and the three navigation settings in their consumers.

### Design observations

- **Repeated gesture decisions.** The [config](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/config.ts#L5-L6), Map options and two sets of instructions can diverge. Define the gesture policy and wording together. The [README](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/README.md#L55) currently promises a tap on any touchscreen.
- **Progress count maintenance.** The [total](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/app.ts#L81-L84) is correct today. Five app steps, nine OSM steps, two neighborhood steps and seven datasets produce 23. The [step lookup](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/db.ts#L25-L35) accepts arbitrary strings and silently ignores unmatched keys. Type the keys against DB phases and layer names, and test the total against the emitted sequence.
- **Copied program drift.** [Source generation](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/source.ts#L341-L344) injects separate markup by matching `const collection:`. The copy lacks the initial pressed and live-region states. Share the setup and include `width: 'auto'` in the [excerpt](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/code.ts#L174-L180) to demonstrate resize preservation.
- **Unnecessary selection updates.** Reapplying an unchanged selection to another chart clears its local brush. The cancellation experiment below shows why the linked example should avoid that write.

## Spec

1. **“New example P13” cannot run on the current base.** The removed import breaks both the page and its generated program. After migrating identity, the charts render and the one-finger Scroll and Brush modes work.
2. **“Linked charts” lose the initiating brush on cancellation.** Brush the scatterplot, then start and cancel a histogram brush. [P13 forwards every end event](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/gallery/src/autk-plot/touch-charts.ts#L50-L54), including the [restored selection](../autk-plot/src/plot-base-interactive.ts#L941-L957). Calling [setSelection](../autk-plot/src/plot-base-interactive.ts#L364-L384) on the first chart removes its rectangle. All 15 selected IDs remained, but the rectangle width fell from 343.14 to 0 CSS px on the page and from 509.98 to 0 in the copied program. In a separate probe, skipping redundant writes to peers preserved both rectangles with reversed rows, ID zero and sparse IDs above 32 bits. Keep Clear explicit even when the ID set is already empty.
3. **“With a mouse, double-click still selects. The hints match.”** The [map constructor](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/map.ts#L53-L58) chooses one gesture for every input from the primary pointer at startup. With a coarse primary pointer, a single mouse click selected ID zero. A subsequent double-click emitted `[]` then `[0]`, leaving the selection unchanged. With a fine primary pointer the single click emitted nothing and the double-click selected once. Prefer an opt-in Map policy that distinguishes a touch tap from a mouse double-click before selection toggles. Existing [pickOn options](../autk-map/src/api.ts#L63-L67) apply to the whole map. Include the gesture in the [Local building guide](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/ui.ts#L26-L30) and keep City and Impact consistent.
4. **“The Urbane and gallery tests pass” no longer holds on the review branch.** The [inspector test](../usecases/test/vitest/browser/integration/urbane-scenario-cards.browser.ts#L96-L107) stops at line 99 expecting “Explore the map and charts”. The new message starts with “Double-click a neighborhood”. Update both desktop assertions and add the touch case without weakening the existing layout checks.

The loading behavior met the stated requirements in the tested workflow. The [layer preparation](https://github.com/urban-toolkit/autark/blob/7a0dd149ac2536b91fca34279db13a7393b12bfd/usecases/src/urbane/src/db.ts#L78-L105) retains the same layer order. No unrelated application features were identified.

**Summary.** Standards has five documented findings and four design observations, led by positional street identity and a removed Core API. Spec has four findings, with P13 unavailable on the review branch until the identity migration.
