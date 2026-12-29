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
| UI | [example-source.ts](../../../../gallery/src/autk-ui/example-source.ts) reads `// Example focus` through `// End focus` where present. Check the generated host and the fallback for older pages. |
| Tests | `gallery/test/vitest/node/integration/` checks the catalog and UI contracts. `gallery/test/playwright/e2e/` holds browser and copied-program tests. |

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
Without the ID it samples each module. A passing import establishes startup
only. Check every relevant variant and assert the promised effect separately.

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

Use `npm run test:dev` between batches and `npm run test:task` at completion.
Inspect the selection with `-- --plan` and cover anything missed. The
[project workflow](../../../../AGENTS.md#testing-and-verification) governs
builds and release checks.

When updating review status, preserve other modules and pending decisions.
Count Done, Keep, Clarify and Fix from inventory rows. Reconcile the summary,
module breakdown and total with the current catalog.
