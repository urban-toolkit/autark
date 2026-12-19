# 5. Separate visibility metrics from GPU resource ownership

[Takeaways](AUTARK-TAKEAWAYS.md) · [Urbane](AUTARK-USAGE.md#urbane) · [Shadows](AUTARK-USAGE.md#shadows) · [Next — UI](06-WORKSPACE-UI.md)

**Decision.** Investigate two independent changes. Give Urbane an optional per-object pixel metric through `ComputeRender`. For Shadows, benchmark a reusable depth implementation built on the exported `GpuPipeline` before adding another public compute abstraction.

## Finding ownership

See the [classification definitions](AUTARK-TAKEAWAYS.md#how-to-read-the-classifications).

| Finding | Classification | Owner and action |
| --- | --- | --- |
| Urbane needs per-object projected pixel coverage | Missing library capability | Add an optional `autk-compute` metric. The current sample ratio counts views with hits and behaves according to that definition. |
| Shadows recreates depth resources per direction | Application implementation opportunity · prospective optimization | Pilot reuse with the existing `GpuPipeline` helpers and compare it with the current renderer. The performance benefit is unmeasured. |
| A reusable depth session could help future analyses | Missing library capability · conditional proposal | Consider a public API after a performance and correctness comparison and evidence of a second consumer. |
| Direction clustering, accrual and attribution | Application responsibility | Keep research policies in Shadows and validate modeling differences independently of resource management. |

## What already works

[Urbane](../../usecases/src/urbane/src/compute-score.ts) delegates weighted scoring to `ComputeGpgpu` and [sky sampling](../../usecases/src/urbane/src/compute-sky.ts) to `ComputeRender`. The app selects the inputs and interpretation. The toolkit handles data binding and execution. [Shadows](../../usecases/src/shadows/engine/scene.ts) reuses core meshes but [runs depth](../../usecases/src/shadows/engine/area.ts) in both live area branches. Its [instant comparison](../../usecases/src/shadows/engine/instant.ts) uses `ComputeGpgpu`. The reference import in the initial bundle overstates live adoption.

**Current API example.** This reduced Urbane configuration assumes a unique `urbaneId` on every input building and prepared viewpoint features. The app supplies eight heights, and the renderer samples 36 directions at each.

```ts
import { ComputeRender } from '@urban-toolkit/autk-compute'
import type { FeatureCollection } from 'geojson'

export function visibility(buildings: FeatureCollection, eyes: FeatureCollection) {
  return new ComputeRender().run({
    layers: [{
      id: 'buildings', type: 'buildings', collection: buildings,
      objectIdProperty: 'urbaneId'
    }],
    viewpoints: { collection: eyes, sampling: { directions: 36 } },
    camera: { fov: 45, clip: { near: 1, far: 1500 } },
    aggregation: { type: 'objects' },
    tileSize: 96
  })
}
```

## Track A. How much of the image does an object cover?

The [count shader](../../autk-compute/src/shaders/render-count.wgsl#L47) increments class counts for visible pixels. For objects it sets a flag in an object-by-sample buffer. The [CPU reduction](../../autk-compute/src/compute-render.ts#L1083) counts positive samples. The area covered is unavailable after that operation.

Use a synthetic pair of 8 × 8 tiles per viewpoint. Assume both walls appear in both tiles and contribute the following visible pixels after depth testing.

| Object | Pixels in each tile | Samples with a hit | Existing sample ratio | Proposed pixel fraction |
| --- | --- | ---: | ---: | ---: |
| Thin edge | 1 and 1 | 2 | 100% | 2 / 128 = 1.5625% |
| Wide facade | 32 and 32 | 2 | 100% | 64 / 128 = 50% |
| Hidden wall | 0 and 0 | 0 | Absent from sparse result | Absent, read as zero for a known object |

**Proposed API.** Preserve the current object aggregation and sparse key format. The new option requests additional fields per viewpoint. Denominators include all rendered pixels, including background. This definition measures projected image area. It makes no claim about hemispherical exposure or total surface area.

```ts
type ObjectAggregation = { type: 'objects'; coverage?: 'tile-pixels' }
type ObjectMetric = {
  visible: true
  sampleRatio: number
  coverage?: { visiblePixels: number; totalPixels: number; fraction: number }
}
export const coverageMode: ObjectAggregation = {
  type: 'objects', coverage: 'tile-pixels'
}
export function percent(metric: ObjectMetric): number {
  if (!metric.coverage) throw new Error('Pixel coverage was not requested')
  return 100 * metric.coverage.fraction
}
```

Only interpret absence as zero for an object known to have been included in a successful run. Missing scene input and failed sampling should remain distinguishable. When combining viewpoints, sum numerators and denominators if their sample counts differ.

**Implementation sequence**

1. Pin the current hit metric, encoded object keys and sparse output with [render tests](../../autk-compute/test/render-webgpu-cases.ts). Add known visible, hidden and partially clipped fixtures.
2. In coverage mode, increment the existing per-sample object slot for each passing pixel. Preserve binary flags on the default path. Retain positive-sample counting and accumulate pixel totals separately across batches. Check per-tile counter bounds and use a sufficiently wide host accumulator for totals.
3. Verify that each sample's summed visible object pixels never exceeds its area. Compare single-batch and split-batch totals. Test duplicate identifiers, multiple layers and zero samples. Measure atomic contention and readback cost.
4. Show both metrics on fixed [Urbane viewpoints](../../usecases/src/urbane/src/compute-impact.ts) in a pilot. Keep labels and baselines distinct. Switching the default metric requires separate scientific validation.

## Track B. Which depth resources can survive multiple directions?

[Shadows' depth routine](../../usecases/src/shadows/engine/depth.ts) projects receivers and triangles for each direction, requests a device, builds two pipelines, allocates resources, reads classifications and destroys the device. The direction-dependent projection makes reusing unchanged projected vertices incorrect. Device acquisition, shader modules, compatible pipelines and buffer capacity are better first candidates.

The [public pipeline base](../../autk-compute/src/compute-pipeline.ts) already provides protected device access, staging buffers, readback and error scopes. Prototype a subclass in the app. Never destroy a borrowed device. Dispose only owned resources and rebuild them after [device loss](../../autk-compute/src/device-manager.ts).

**Conditional proposal.** If the pilot demonstrates a benefit and another analysis can use it, expose a scene-scoped depth session. This sketch uses flat XYZ coordinates in a documented local metric frame.

```ts
interface DepthSession {
  classify(input: {
    receivers: Float32Array
    towardLight: readonly [number, number, number]
    resolution: number
    biasMeters: number
  }): Promise<Uint8Array>
  dispose(): Promise<void>
}
declare function openDepthSession(scene: {
  triangles: Float32Array
  revision: string
}): Promise<DepthSession>

export async function evaluate(triangles: Float32Array, receivers: Float32Array) {
  const session = await openDepthSession({ triangles, revision: 'scene-1' })
  try {
    return await session.classify({
      receivers, towardLight: [0, 0, 1], resolution: 4096, biasMeters: 1
    })
  } finally {
    await session.dispose()
  }
}
```

Define one status byte per receiver in input order. Reserve 0 for illuminated, 1 for occluded and 2 for below-horizon light. Validate finite coordinates, triangle stride, nonzero direction and device limits. Serialize calls while buffers are shared. Disposal waits for submitted work, rejects new calls and is idempotent. Replace the session when the scene revision changes.

**Evidence required.** Compare the existing implementation, shared-device-only variant and cached-pipeline variant with identical directions, receiver order, bias and meshes. Record setup, projection, uploads, submission, readback and peak allocations. Compare classifications independently for ground, roofs and facades. First require agreement with the current depth algorithm, then compare both against ray references. The [previous diagnostic](PAPER-APPS.md#automated-evidence) already found surface disagreements. Reusing resources cannot resolve a modeling error. Keep direction clustering, accrual periods and caster attribution in Shadows.
