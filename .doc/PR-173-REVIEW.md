# PR #173 · Category colors, whole-mark hover and chart titles

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/173) · [Reviewed diff](https://github.com/urban-toolkit/autark/compare/5a1c91ba3f5a938fe0beddca63fdfe0de0add71f...70a2df2fa0bc7ca1b508fd0512797cd567fe3479) · [Review queue](PR-REVIEW-2026-12-24.md)

**Applied with corrections on `feat/pr-review`.** The [layout tests](../autk-plot/test/vitest/browser/dom/title-legend.browser.ts) cover compact heights and the chart default. Both margins share a growth budget. If the title and legend cannot fit, the SVG retains an accessible title. The [color and hover tests](../autk-plot/test/vitest/browser/dom/bar-category-color.browser.ts) use reordered, filtered data with zero and large IDs. Only a renamed category from `binning-1d` falls back to the label. The [hover tests](../autk-plot/test/vitest/browser/dom/hover-parts.browser.ts) also check switching between whole and proportional modes.

Chrome checks on the corrected build found no negative rectangle heights at 60, 70 or 80 px. The two-bin histogram retained its original red palette. With zero, one or both V1 records selected, both sampled pixels turned orange during whole-bar hover. Clearing hover restored the original colors and preserved the IDs in all three cases. The rest of this report describes the original patch.

**Original recommendation.** Keep all four capabilities. Protect compact charts, preserve existing numeric color mappings and make whole-bar hover visible over a selection. Review the corrected Plot behavior before porting touch support from #165.

## Scope and evidence

The open PR at `70a2df2f` changes nine files in Plot in one commit (+139, −13). Local merge simulations succeeded against `main` at `12fb6780` and `feat/pr-review` at `b2376f5d`, which includes #175. The checks used an isolated copy of the latter result. Neither branch received the patch.

The Plot build and TypeScript check passed. All 186 Node tests and 446 browser tests passed. Additional Chrome comparisons used the public `AutkPlot` constructor and the same inputs on both builds. The [GitHub job](https://github.com/urban-toolkit/autark/actions/runs/51431575770/job/158925596906) failed on the Urbane tutorial timeout also seen on main. The local checks covered Plot only.

| Requested behavior | Observed in Chrome |
| --- | --- |
| Hide an explicitly empty title | `labels: { title: '' }` removed the title. The [taxi flow example](../gallery/src/autk-map/manhattan-taxi-flows.ts) already requests this. |
| Separate the title and series legend | The 320 × 180 test passed. A 60 px top margin stayed at 60 px. |
| Color bars by category | With `binning-1d` and `color: 'cls'`, categories V1, Dry and V4 used the requested colors. The current branch rejects that field after binning. |
| Highlight a whole aggregate on demand | `plot.setHover([id], { whole: true })` highlighted an unselected bar. Omitting the option restored proportional hover. |

## Standards

1. **Test identity independently.** The [bar test](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/test/vitest/browser/dom/bar-category-color.browser.ts#L38-L44) gets IDs with `slice(1, 3)` and accepts any highlighted rectangle. The [hover test](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/test/vitest/browser/dom/hover-parts.browser.ts#L40-L61) assumes the first ID belongs to the first bar. Follow the [identity rule](../AGENTS.md#feature-identity) with reordered and filtered records, explicit zero and large IDs, and assertions on the intended category and its neighbor.
2. **Match the API documentation to the supported bindings.** The [color description](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/api.ts#L87-L92) suggests any transform input can supply color. The [shape registry](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/transforms/registry.ts#L55-L73) assigns color directly to `value` for two-dimensional bins. Even `fold` outputs both a category and a composite label. Document the supported category mapping and provide a working linked-map example under the [development guidelines](../AGENTS.md#development-workflow).
3. **Maintainability suggestion.** [Part generation](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plot-base-interactive.ts#L681-L684) and [hover painting](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plot-base-interactive.ts#L986-L995) express the same three conditions in opposite forms. Share a predicate and reuse the two-bin fixture across the proportional and whole-hover tests.

## Spec

1. **Compact charts can produce invalid SVG geometry.** The PR says “A title no longer overlaps the series legend.” The [margin calculation](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plots/registered.ts#L919-L933) raises the top margin to 40 px while the bottom can consume another half of the original drawing area. Use the [two-series fixture](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/test/vitest/browser/dom/title-legend.browser.ts#L6-L38) with margins of 20 top, 10 right, 30 bottom and 40 left. At a width of 320 px the [clear rectangle](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plots/registered.ts#L962-L967) had heights of −15, −10 and about −3 px for chart heights of 60, 70 and 80 px. The baseline produced no negative heights. Budget both margins together and define a compact layout when the labels cannot fit. Test the drawing area and actual title and legend bounds.
2. **Existing histograms change color.** The PR says “Apart from the title and margin fixes, existing charts draw as before.” The [new mapping](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plot-base-data.ts#L495-L503) treats an input axis position as an output field position. With values `[1, 2, 3, 9]`, two count bins, `axis: ['value', '@transform']` and `color: 'value'`, both builds produced counts 3 and 1. The baseline colored those counts dark and light red. The candidate colored the range labels blue and yellow. Preserve a valid rendered field and map a renamed category only when the transform defines that correspondence. Test both the numeric and categorical cases.
3. **A selection can hide whole-bar hover.** The PR says “whole lights the entire bar.” [Hover painting](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plot-base-interactive.ts#L986-L1005) changes the base mark under an opaque [selection copy](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plots/registered.ts#L1566-L1604). In a bar with two V1 records, select zero, one or both contributors and hover ID `1099511627795` with `whole: true`. The other ID is `0`. Chrome screenshot samples at 25% and 75% of bar height show the effect below. Render whole hover above the selection, then reveal the original selection on clear. Assert the visible colors and unchanged IDs.

   | Selected contributors | Upper / lower during hover | Upper / lower after clear |
   | --- | --- | --- |
   | None | Orange / orange | Yellow / yellow |
   | ID zero | Orange / blue | Yellow / blue |
   | Both | Blue / blue | Blue / blue |

4. **The default depends on chart type.** “Leaving title out still gives the default” works. The [API comment](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/api.ts#L74-L78) promises `Autk Plot` universally. Chrome displayed [Distribution](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plots/barchart.ts#L34) for binned bars and [Series](https://github.com/urban-toolkit/autark/blob/70a2df2fa0bc7ca1b508fd0512797cd567fe3479/autk-plot/src/plots/linechart.ts#L49) for reduced lines. Describe the chart default and assert the exact text in the title test.

**Summary.** Standards has two coverage and documentation gaps plus one maintainability suggestion, led by identity coverage. Spec has three behavior issues and one documentation error, with invalid SVG geometry the most immediate rendering failure.
