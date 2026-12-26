# PR #166 · Bound WebGPU render submissions

December 26, 2026 · [Pull request](https://github.com/urban-toolkit/autark/pull/166) · [Reviewed patch](https://github.com/urban-toolkit/autark/compare/ca1ccba498b20f6fe8649ed962f93513365328dd...a60508f9fada8698769faf18600c4733ee0183f0) · [Earlier review](PR-REVIEW-2026-12-24.md#166--limit-webgpu-render-work-per-submission)

**Follow-up on `feat/pr-review`.** The [batch calculation](../autk-compute/src/pipelines/render/batch.ts) now limits draws independently of the triangle target. A sample that cannot fit in a pass raises a diagnostic before encoding. The [unit tests](../autk-compute/test/vitest/node/unit/pipelines/render/batch.test.ts) cover the draw boundary and smaller device limits. [Pass-count tests](../autk-compute/test/vitest/node/unit/pipelines/render/render-failures.test.ts) cover the triangle threshold. [WebGPU tests](../autk-compute/test/vitest/browser/webgpu/algorithms/resident.webgpu.ts) compare results by ID across batch boundaries.

In Chrome, the corrected browser build planned 12,500 samples per pass for the 4,000-object fixture. The stress probe stopped before encoding. A separate render with 20,000 triangles per sample split 5,001 views into 5,000 and 1, with all 5,001 results matching the reference. Urbane completed startup in Chrome at 768 × 1024 with simulated touch. Instrumentation counted 19,543 sample tiles across 276 multi-tile passes. The largest observed pass contained 71 tiles and 99,657,304 triangles. No physical iPad was tested. The remaining sections describe the original patch.

**Original recommendation — request changes before integration.** Keep the shared pass and triangle budget. Add a draw count limit per pass. In an object visibility case the renderer planned 52 million indexed draws in one pass, exceeding WebGPU’s default of 50 million. The class aggregation path used by [Urbane’s road sky calculation](../usecases/src/urbane/src/compute-sky.ts#L20-L36) combines geometry by layer, so that application alone would miss this case.

## Scope

The open PR at `a60508f9` changes the renderer and one test. It groups camera samples into batches based on scene triangle count and clears the shared color and depth attachments once per batch. Each sample draws into a separate viewport and scissor rectangle. No public API or saved data changes.

GitHub reported a conflict and the [check was canceled](https://github.com/urban-toolkit/autark/actions/runs/51390187058/job/158782448814). Local three-way merges onto `main` at `12fb6780` and `feat/pr-review` at `467a9ea9` both resolved cleanly. Git followed the test into `autk-compute/test/vitest/node/unit/pipelines/render/render-failures.test.ts`. All checks below ran in an isolated copy of the latter merge. Neither branch was merged.

## Standards

1. **Missing regression coverage.** [AGENTS.md](../AGENTS.md#L107-L110) requires automated checks for behavior changes. The [new test](https://github.com/urban-toolkit/autark/blob/a60508f9fada8698769faf18600c4733ee0183f0/autk-compute/test/pipelines/render/render-failures.test.ts#L123-L134) counts queue submissions. Reverting to one render pass per sample would still pass. Count `beginRenderPass` and `drawIndexed` calls as well. In the two-sample fixture, expect one pass and two draws for the small scene, then two passes and two draws for the large scene.
2. **Judgment call on naming.** The [batch calculation](https://github.com/urban-toolkit/autark/blob/a60508f9fada8698769faf18600c4733ee0183f0/autk-compute/src/pipelines/render/render.ts#L266-L267) always allows one sample. A single scene above 100 million triangles therefore exceeds `MAX_TRIANGLES_PER_SUBMISSION`. Rename it to `TARGET_TRIANGLES_PER_SUBMISSION` and document that exception. The encoder now opens one pass, so `encodeRenderPass` describes it more precisely than `encodeRenderPasses`.

## Spec

**Medium severity — the shared pass can exceed the WebGPU draw limit.** The PR says “The tiles do not overlap, so the results stay the same.” The [shared pass](https://github.com/urban-toolkit/autark/blob/a60508f9fada8698769faf18600c4733ee0183f0/autk-compute/src/pipelines/render/render.ts#L1085-L1119) issues one indexed draw per uploaded range per sample. The [WebGPU render pass descriptor](https://www.w3.org/TR/webgpu/#dom-gpurenderpassdescriptor-maxdrawcount) defaults to 50 million draws. The [pass completion rules](https://www.w3.org/TR/webgpu/#dom-gpurenderpassencoder-end) require the draw count to fit.

| Probe input | Observed plan |
| --- | --- |
| 4,000 single-triangle polygons with distinct IDs, object visibility without pixel coverage | 4,000 draw ranges per sample |
| 1,000 viewpoints, 13 directions each, 32 px tiles | 13,000 samples |
| Local device limits and proposed triangle budget | 65,535 samples by device limits, 25,000 by triangle count |
| Actual batch | 13,000 samples × 4,000 draws = **52,000,000 draws in one pass** |

I stopped the instrumented renderer after planning, before encoding those 52 million draws. In a separate small WebGPU test, Chrome rejected two draws in a pass with `maxDrawCount: 1`. The original code opens a separate pass per sample, with 4,000 draws per pass in this example.

**Suggested correction.** Limit samples by the number of draw ranges as well as triangles and device capacity. For this fixture the default draw limit allows 12,500 samples in the first batch and 500 in the second. Test the calculation directly at the boundary, one above it and with zero draws. If a single sample ever exceeds the pass limit, split its draw ranges across passes while preserving attachments or fail early with a clear diagnostic. The one-sample minimum cannot override a hard WebGPU limit.

No unrelated changes were found.

## Verification

Core and Compute built successfully. Compute type checking, 154 render unit tests, four render WebGPU tests and three GPU workspace tests passed. The following review probes ran separately in Chrome 159 with WebGPU on Metal.

| Check | Result |
| --- | --- |
| Class shares, object visibility and pixel coverage | Two isolated squares and an empty view gave the expected full or zero coverage. Each visible object contributed 3,072 pixels across three 32 × 32 samples. Results matched exactly by ID after reversing viewpoints, including IDs 0 and 1,099,511,627,793. |
| Pass counts and partial batches | Nine samples used nine passes on the branch baseline and one on the patch. A temporary eight-triangle budget forced batches of 2, 2, 2, 2 and 1. Both aggregations preserved the results across those boundaries. |
| Production threshold | 10,000 squares produced 20,000 triangles per sample. The unchanged 100 million target split 5,001 samples into 5,000 and 1. All 5,001 sky fractions matched the expected alternating covered and clear views. |
| Local timing | With 20,000 triangles and 256 samples at 64 px, median end-to-end time fell from 14.4 ms to 11.6 ms. Eight runs per revision alternated order after warmup. Both revisions fit one submission, so this measures the shared-pass case. |

The timing includes CPU work and readback. It cannot establish the longest GPU submission, peak memory or iPad stability. The author’s earlier 5 s to 34 ms result used another renderer revision. Measure those quantities on the target iPad with the current Urbane workload before claiming that the loading stall is resolved.

**Standards** had 2 findings, led by missing pass-count coverage. **Spec** had 1 finding, a shared pass that can exceed the WebGPU draw limit.
