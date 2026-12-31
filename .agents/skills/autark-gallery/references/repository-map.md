# Repository map

All commands run from the feature worktree root. Check the current code before
using an older finding in [.doc/GALLERY-REVIEW.md](../../../../.doc/GALLERY-REVIEW.md).

## Find the owning files

| Concern | Start here |
| --- | --- |
| Card, section, title, subtitle, action, services | [gallery/catalog.ts](../../../../gallery/catalog.ts). The first module owns the lesson. Keep HTML metadata in sync. |
| Live page | `gallery/src/<module>/<lowercase-id>.html` and matching `.ts`. For a new lesson append the next two-digit ID in that module. Keep existing IDs and paths stable. |
| Shared page and variants | [gallery/src/example.ts](../../../../gallery/src/example.ts) refreshes the excerpts from URL and control state. Open the collapsed program to inspect the actual code. |
| Focus and copy | [gallery/code.ts](../../../../gallery/code.ts) and [gallery/source.ts](../../../../gallery/source.ts). Inspect their early returns before adding a case. |
| Compute | Use the shared generators in `gallery/code.ts` and `gallery/source.ts` for all Compute lessons. Check WebGPU results in Chrome. |
| UI | Follow the [extraction markers](teaching-code.md#minimize-the-copy) and check the generated host. Use [paired views](../../../../gallery/src/autk-ui/paired-views.ts) and [map slots](../../../../gallery/src/autk-ui/map-layout.ts) for live layouts. |
| Tests | `gallery/test/vitest/node/integration/` checks the catalog and UI contracts. `gallery/test/playwright/e2e/` holds browser and copied-program tests. |

## Review UI coverage

For each ID, record its base analysis, first action, observable result and
what the reader would lose if it disappeared. Compare the
[coverage study](../../../../.doc/AUTK-UI-COVERAGE.md) with the current
catalog and [UI integration tests](../../../../gallery/test/vitest/node/integration/ui-examples.test.ts).
Separate calls in the live page and shared helpers, the standalone program
and the guide. A call count cannot establish that a reader can complete a task.

When merging lessons, name the destination for each retained behavior.
Keep the UI index in a single numeric sequence. Update search topics,
`tryIt`, the focus, the copy and the coverage study together. Keep guide-only
calls in type-checked snippets. Verify the distinction between DOM and state
exports with the integration test.

For an explicit renumbering or retirement, review
[previous pages](../../../../gallery/previous-pages.ts) and
[redirects](../../../../gallery/redirects.ts). Test named links, search codes
and saved URLs including the query and hash. A reused bare numeric URL opens
the current lesson. Route an older link only when its state identifies it.

## Exercise the displayed code

After building the required packages, replace PLOT03 with the target ID.

```sh
AUTK_GALLERY_EXAMPLE=PLOT03 AUTK_LOCAL_E2E=gallery \
  node_modules/.bin/playwright test -c test/playwright.config.ts --project=gallery lesson.spec.ts
```

The [shared check](../../../../gallery/test/playwright/e2e/lesson.spec.ts)
opens the default live page, checks common panel boundaries and type-checks
the displayed program. It imports that program on an isolated Vite page
with local data, the DB asset plugin and a bare canvas only when required.
Without the ID it samples each module. Use `AUTK_GALLERY_EXAMPLE=UI` for
all UI copies after changing shared generation. A passing import establishes
startup only. Check the promised effect separately.

For a UI refinement, run the affected page and its copied program together.
Replace both occurrences of UI04. Use the
[transition checks](visual-design.md#inspect-transitions) to choose assertions.

```sh
AUTK_GALLERY_EXAMPLE=UI04 AUTK_LOCAL_E2E=gallery \
  node_modules/.bin/playwright test -c test/playwright.config.ts --project=gallery \
  workspace.spec.ts lesson.spec.ts -g UI04
```

For a new lesson add a focused test using the existing Playwright fixture.
Follow [Plot](../../../../gallery/test/playwright/e2e/plot-examples.spec.ts)
for chart interactions or [MAP06](../../../../gallery/test/playwright/e2e/camera.spec.ts)
for inspecting a rendered map. Measure results after the interaction.
Include a regression case for each corrected bug. Choose checks that match
the interaction.

- [Touch and linked views](../../../../gallery/test/playwright/e2e/touch.spec.ts).
  Use touch input to tap an already highlighted shape, pan, brush, switch
  back to scrolling and clear. Verify the tapped feature and its values,
  the marks in the other view and the camera after a brush. A stable
  landmark can reveal an unexpected camera move even when IDs are correct.
  For a numeric brush, test a value just outside the bounds. A mark can
  overlap the rectangle even when its value falls outside the query.
  Check custom hosts outside `#app` for clipped content separately.
- [Tile selection](../../../../gallery/test/playwright/e2e/select-tiles.spec.ts).
  Exercise a saved region after editing it. For a fixed selection grid,
  distinguish the picked region from the imagery level at different zooms
  and pixel densities. For numeric imagery, check an edge tile, band changes
  and the rendered context at low and high opacity.

Batch related feedback. Use `npm run test:dev` during iteration and run
`npm run test:task` once after the batch is complete. Inspect the selection
with `-- --plan` and cover anything missed. The
[project workflow](../../../../AGENTS.md#testing-and-verification) governs
builds and release checks.

When updating review status, preserve other modules and pending decisions.
Count Done, Keep, Clarify and Fix from inventory rows. Reconcile the summary,
module breakdown and total with the current catalog.
