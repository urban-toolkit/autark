# PR #165 · Touch navigation, drawing, brushing and 3D picking

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/165) · [Reviewed diff](https://github.com/urban-toolkit/autark/compare/ca1ccba498b20f6fe8649ed962f93513365328dd...f3d2a630b441f915a7be469834ced75a53afbe93) · [Review queue](PR-REVIEW-2026-12-24.md)

**Applied on `feat/pr-review` with corrections.** Map retains the #175 drawing surface. [Gesture tests](../autk-map/test/vitest/node/unit/gesture-session.test.ts) cover frame timing and short pinches. [Deletion tests](../autk-map/test/vitest/browser/rendering/selection-arrows.webgpu.ts) require a confirmed tap. [Keyboard tests](../autk-map/test/vitest/browser/rendering/region-drawer.webgpu.ts) protect the focused control. [WebGPU tests](../autk-map/test/vitest/browser/rendering/render-order.webgpu.ts) compare visible roofs with mouse and touch picks on flat maps and terrain. [Plot tests](../autk-plot/test/vitest/browser/dom/touch-lifecycle.browser.ts) cover cancellation, partial shares, simultaneous contacts and resizing.

The remaining sections describe the original submission before these corrections.

**Original recommendation — request changes.** A canceled touch can delete a region or replace an existing selection. Pressing Enter on the focused Cancel button can submit a polygon. Correct these behaviors before building the application interactions in #169.

## Scope and compatibility

The open PR at `f3d2a630` contains five commits across 24 files (+1,159, −144). Its [GitHub job](https://github.com/urban-toolkit/autark/actions/runs/51383003319/job/158769954425) was canceled.

- **Map** adds tap recognition, pinch, pan and orbit. `touchOrbit` defaults to `'centroid'`. The other modes are `'twist'` and `'off'`, which retains pinch zoom. The built-in toolbar adds Finish and Cancel. Applications can call `finishSelectionPolygon()` and `cancelSelectionDrawing()`. The optional [selection toolbar](../autk/src/map-ui.ts#L139) still lacks both buttons.
- **Plot** adds `touchMode` and `setTouchMode()`. The default `'legacy'` captures the chart, `'scroll'` allows page scrolling and `'brush'` limits touch capture to brush areas. With automatic width, `preserveBrushOnResize: 'data'` reprojects supported axes. Unsupported axes lose their brush visual.
- **Existing mouse workflows** also change. A visible building in another layer can block a pick. Validate this independently from gesture handling.
- **Related work** includes touch-sized UI controls in [#168](PR-168-REVIEW.md), the WebGPU drawing surface in #175 and chart layout and hover changes in [#173](PR-173-REVIEW.md). Retain those changes when adapting #165. Port #169's application changes separately to avoid reapplying #165 and #167.

## Verification

Local three-way simulations found conflicts in the Map README and the retired render-order and brush-phase tests on `main` at `12fb6780`. The review branch at `b81b1b79` also conflicts in `region-drawer.ts`. No branch received the patch.

In an isolated copy of the review branch simulation, I retained the HTML pointer surface from #175 and attached the lost-capture handler there. I moved tests into the current catalog, updated imports, used current mesh and selection IDs, and ported cases to the shared fixtures. A legend test counted every pressed button after the visibility buttons gained `aria-pressed`. Scoping the query to legend buttons fixed that assertion.

| Check on the adapted copy | Result |
| --- | --- |
| Map and Plot package builds with TypeScript | Passed |
| Node suites | 1,117 tests passed across 62 files |
| Chrome suites including WebGPU | 509 tests passed across 65 files |
| Additional gesture, keyboard, selection and depth probes | Failures detailed below |

The passing counts exclude the additional probes. The review used simulated input in Chrome and a camera test double in Node. Physical touch devices, touch navigation over terrain and the full repository CI suite remain unverified.

## Standards

1. **Test discovery blocks integration.** The [test catalog](../test/catalog.mjs#L12-L34) rejects the two new files directly under `test/`. Move [gesture-session](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/test/gesture-session.test.ts#L1-L3) into `test/vitest/node/unit` and [touch-lifecycle](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-plot/test/touch-lifecycle.browser.ts#L1-L6) into `test/vitest/browser/dom`. Port the other two tests to the [current rendering](../autk-map/test/vitest/browser/rendering/render-order.webgpu.ts) and [brush](../autk-plot/test/vitest/browser/dom/brush-phase.browser.ts) suites.
2. **Keyboard cancellation submits a polygon.** The [Cancel button](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/map-ui.ts#L494-L501) competes with a [document-level Enter shortcut](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/region-drawer.ts#L69-L102). After three simulated taps, clicking Cancel removed the draft. Focusing Cancel and pressing Enter instead created a selection containing one region and left the polygon tool active. Respect native control activation and test both paths against the [drawing contract](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/README.md#L125).
3. **A canceled brush can change selection ownership.** The [backup guard](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-plot/src/plot-base-interactive.ts#L826-L841) checks all page contacts. This leaves no saved state for some gestures. Follow the [identity and snapshot rules](../AGENTS.md#feature-identity) and test both contact orders and separate axes. See Spec 3.
4. **The pinch test masks a dropped movement.** The [modified test](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/test/on-demand-rendering.test.ts#L227-L236) repeats a stationary move. Preserve the original single-move case as a [regression test](../AGENTS.md#L107) and settle pending input on a frame or eligible release. See Spec 2.
5. **Equal-depth picking disagrees with visible geometry.** The [flat pass](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/map-flat.ts#L132-L140) and [terrain pass](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/map-terrain.ts#L544-L551) draw the pick target after the other buildings. In the flat WebGPU probe the selectable green roof was at height 2. A second red roof at the same height covered it, yet the click returned the green roof's ID. This violates the [Map visibility rule](../AGENTS.md#L67). Match the scene's draw order and depth ties, include the target's position in cache validity and test both orders on flat maps and terrain.

   | Red roof height | Visible center pixel (RGB) | Pick on green layer | Expected |
   | --- | --- | --- | --- |
   | 4 | 219, 0, 0 | No hit | No hit |
   | 2 | 219, 0, 0 | ID 0 | No hit |
   | −1 | 0, 219, 0 | ID 0 | ID 0 |

6. **Tests rely on positional identity.** The [old mesh test](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/test/render-order.webgpu.ts#L291-L301) uses `featureIndex: 0`. The [touch test](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-plot/test/touch-lifecycle.browser.ts#L101-L116) passes a raw number to `setSelection` and assumes sequential allocation. Use explicit, reordered [session IDs](../AGENTS.md#L29-L37), including zero and values above 32 bits, and verify the same shares after cancellation.
7. **Document the Plot API.** The [current Plot guide](../autk-plot/README.md#L75) covers boolean resize behavior. Add a public example for the [new options](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-plot/src/api.ts#L68-L78), including unsupported axes and deferred changes, as required by the [development workflow](../AGENTS.md#L103).

**Maintainability suggestion.** The [gesture reset methods](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/events-mouse.ts#L560-L572) duplicate `this.mode = null`, `this.pinchTwist = false` and `this.reported.clear()`. One reset method taking the next pair or `null` would keep the two paths aligned.

## Spec

1. **Deletion happens before tap confirmation.** The PR promises “tap tolerance and cancellation.” In Delete mode, a synthetic contact 10 CSS px outside a region reached the [12 px edge tolerance](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/selection-overlay.ts#L451-L465). The region count went from one to zero on pointer down and stayed zero after movement and cancellation. [Deletion also cascades to connected flows](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/selection-overlay.ts#L567-L577). Keep a candidate until a valid release. Discard it on movement beyond tolerance, another contact, a tool change or cancellation. Retest both regions and arrows.
2. **Parallel motion can zoom, and a short pinch can disappear.** The PR expects positions “in the same frame.” The [pairing logic](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/events-mouse.ts#L530-L548) groups reports by pointer ID without a frame boundary. With initial x positions (50, 150), report A=51 at 16 ms, B=160 then A=60 at 32 ms, and B=170 then A=70 at 48 ms. The camera spy recorded four zoom calls and zero yaw calls. In a separate run, keeping A fixed and moving B from 150 to 210 once before release produced zero zoom calls. Evaluate the latest coordinates together and flush pending motion before releasing the pair.
3. **An earlier toolbar contact defeats cancellation.** The PR promises to restore “the full earlier selection, including its origin and partial coverage.” In Chrome, start with external ID 2 and one quarter selected. Hold a toolbar contact, drag a brush with another finger, then cancel the brush first. The [end handler](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-plot/src/plot-base-interactive.ts#L915-L930) emitted one final event, but the plot changed from `[2]` with direct provenance and 1/4 coverage to `[0, 1]` with inverse provenance and no partial coverage. Save state for the owning brush or explicitly reject the competing start before D3 processes it.
4. **Combined pinch and twist can become tilt.** The [documented gesture](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/README.md#L121-L123) requires parallel vertical motion for tilt. In twist mode move (50, 50) and (150, 50) to (30, 59) and (170, 90). The gap grows by 43% and turns by 12.5 degrees. The [recognizer](https://github.com/urban-toolkit/autark/blob/f3d2a630b441f915a7be469834ced75a53afbe93/autk-map/src/events-mouse.ts#L544-L551) sees two positive vertical deltas and calls pitch alone. Check whether the movement vectors actually align before preferring tilt.

The optional `touchOrbit: 'off'` mode extends the PR summary and is documented in the Map README.

**Summary.** Standards has seven findings and one maintainability suggestion. The most consequential control failure is Enter committing a draft through Cancel. Spec has four findings, with immediate deletion and its potential cascade posing the greatest risk of lost work.
