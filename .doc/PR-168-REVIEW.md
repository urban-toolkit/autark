# PR #168 · Touch controls in Autark UI

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/168) · [Reviewed patch](https://github.com/urban-toolkit/autark/compare/ca1ccba498b20f6fe8649ed962f93513365328dd...42c737c6a10d1a882d9df94bdba4fbf3aa0c5655) · [Earlier review](PR-REVIEW-2026-12-24.md#168--enlarge-controls-for-coarse-pointers)

**Follow-up on `feat/pr-review`.** The branch now includes a minimum width for standard buttons with a coarse primary pointer, space for both toolbars in compact headers and grid updates on primary-pointer changes. The [browser tests](../autk-ui/test/playwright/behavior/pointer.spec.ts) cover the fixes. The [README](../autk-ui/README.md#touch-sized-controls) lists the token defaults and their scope. On the corrected branch, Help and “+” both measured 44 × 44 CSS pixels at 320, 375 and 768 px in Chrome. All 44 horizontal samples through the middle of the toolbar button hit it inside the 50 px slot. Switching between mouse and touch updated the collapsed track between 40 and 48 px without a resize. Urbane retained its initial layout at all three widths. The development checks passed 331 tests, including 147 UI Playwright tests and 23 Gallery scenarios.

The remaining findings and measurements describe the original patch.

**Original recommendation — request changes before integration.** Keep the primary-pointer media query. Add regression tests, make the compact header fit the enlarged controls and refresh collapsed grid tracks when the pointer changes. Clarify what the size tokens guarantee. If the goal includes a minimum hit area of 44 × 44 CSS pixels, short buttons also need a minimum width. Keep any accepted adjustments together in the #168 commit.

## Scope and evidence

The open PR targets `main`. Its single commit `42c737c6` adds 13 lines across the [size tokens](https://github.com/urban-toolkit/autark/blob/42c737c6a10d1a882d9df94bdba4fbf3aa0c5655/autk-ui/src/styles/tokens.css#L67-L74) and the [UI README](https://github.com/urban-toolkit/autark/blob/42c737c6a10d1a882d9df94bdba4fbf3aa0c5655/autk-ui/README.md#L351-L353). No JavaScript, public signatures, dependencies or saved data formats change. The [GitHub job](https://github.com/urban-toolkit/autark/actions/runs/51392467747/job/158790389277) was canceled.

A three-way merge onto `feat/pr-review` at `cb7938a3` resolved cleanly in a temporary tree. The workspace build, UI type check, 58 UI Node tests and 135 Playwright tests across Chromium, Firefox and WebKit passed there. The measurements below used Chrome 159 with simulated input. No physical phone, tablet or hybrid laptop was tested.

### Measured at 375 CSS pixels wide

The comparison used the same compiled UI components and stylesheet with the original and proposed token files. Dimensions are rounded to the nearest CSS pixel. The fine-pointer measurements stayed the same before and after the patch.

| Control or token | Original, coarse | PR, coarse | PR, fine |
| --- | ---: | ---: | ---: |
| Small / medium / large | 28 / 32 / 40 | 44 / 44 / 48 | 28 / 32 / 40 |
| Help icon in a button group | 33 × 32 | 33 × 44 | 33 × 32 |
| “+” in the same group | 35 × 32 | 35 × 44 | 35 × 32 |
| “Clear” | 61 × 32 | 61 × 44 | 61 × 32 |
| “Existing” tab | 78 × 34 | 78 × 46 | 78 × 34 |
| Select | 85 × 32 | 85 × 44 | 85 × 32 |
| Vertical toolbar button outside the header | 28 × 32 | 44 × 44 | 28 × 32 |
| Collapsed column on initial layout, width | 40 | 48 | 40 |

At widths of 320, 375, 768 and 1280 px, the coarse-pointer fixture had no horizontal page overflow. A simulated tap on Help invoked its handler once at each width. A 1280 px viewport with a coarse primary pointer still received the larger tokens. The browser decides which pointer is primary. A touchscreen laptop keeps compact defaults only while its primary pointer is fine.

### Urbane

[Urbane imports the public UI stylesheet](../usecases/src/urbane/main.css#L1). After Manhattan finished loading, the initial view showed three buttons or selects at 375 × 812 and 768 × 1024, and four at 320 × 700. The shortest was 44 px at every size. The page had no horizontal overflow. This reproduces the author's observation for the initial view. The [Neighborhoods and Roads checkbox labels](../usecases/src/urbane/main.html#L173-L175) were 17 px high at 375 and 768 px. Those labels fall outside the button and select check. The probe did not exercise every drawer or sheet. The follow-up run traced the startup 404 to the favicon.

## Standards

1. **Hard violation — missing automated coverage.** [AGENTS.md](../AGENTS.md#L107-L108) requires tests for behavior changes in the owning package. The patch changes the default dimensions without adding a test. The [touch test](../autk-ui/test/playwright/behavior/contracts.spec.ts#L95-L119) accepts option rows as short as 32 px. Assert all three token values with coarse and fine pointers at the same viewport width, then measure representative rendered controls. Removing the new media query should fail the coarse test.
2. **Judgment call — the documentation overstates the guarantee.** The README says “control sizes to at least 44 CSS pixels.” Individual controls consume those variables differently. A [range input](../autk-ui/src/styles/components.css#L292-L300), for example, has its own height rule. Document the three defaults and which dimensions use them. Distinguish a component’s visual dimensions from its interactive area.

## Spec

1. **Partial coverage.** “Makes `autk-ui` controls big enough for fingers.” [Icon buttons](../autk-ui/src/components/actions.ts#L17-L34) use a [height and horizontal padding](../autk-ui/src/styles/components.css#L22-L31) with no corresponding minimum width. Help and “+” stay 33 and 35 px wide. Both pass a height-only check. For square targets, add a coarse-pointer minimum inline size to the relevant button styles and check adjacent controls in narrow groups.

   **Compact header.** “This works on top of the existing workspaces, drawers and sheets.” Place a [vertical toolbar](../autk/src/map-ui.ts#L166-L167) in the top-left slot of `floatingLayout({ compactHeader: 'center' })`. At 375 and 768 px, the [40 px slot with hidden overflow](../autk-ui/src/styles/responsive.css#L145-L153) clips the [44 px button](../autk-ui/src/styles/workspace.css#L75-L76). Only 40 px of its width fit inside the slot. At 1280 px the whole 44 px fits. Reserve space for the toolbar including its padding and borders, and verify that the centered caption stays clear. Page overflow alone misses clipping inside a slot.
2. **Stale grid size after an input change.** “Buttons, tabs, selects and grid rails already use those tokens.” Bind a 375 px grid with a collapsible, initially collapsed first column, a flexible empty sibling and zero gap. Start with a fine pointer. Enable touch through Chrome’s `Emulation.setTouchEmulationEnabled` without resizing. The media query switches and the large token becomes 48 px, but the first track stays at 40 px. Changing the host width to 374 px updates it to 48 px. The reverse transition also left a stale track at 48 px until a resize restored 40 px. The [track calculation](../autk-ui/src/layout/grid-tracks.ts#L157-L165) reads a pixel value when arranging the grid. The [resize observers](../autk-ui/src/layout/responsive.ts#L211-L217) can miss the media change. Recalculate on primary-pointer changes, remove the listener on disposal and test both directions with a fixed host.
3. **Verification gap.** “Where touch is the primary input (`pointer: coarse`), the control size tokens go up to 44 and 48 CSS pixels.” Initial rendering matches this requirement. The submitted checks cover one application and omit a regression test for the compact defaults and dynamic changes. Include a narrow fine-pointer viewport and a wide coarse-pointer viewport so that a width breakpoint cannot accidentally replace the input condition.

No unrelated changes were found.

**Standards** had 2 findings, led by missing automated coverage. **Spec** had 3 findings, led by incomplete target sizing in constrained layouts.
