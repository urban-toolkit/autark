# How do I implement a research method?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [Paper reproduction plan](SHADOW-ACCRUAL-REPRODUCTION.md)

Start with a question from Shadows. **Which surfaces visible to the camera would be shaded from this direction, and which objects block them?** The same camera pixels can feed two different operations.

```text
gpu.renderPipeline → visible positions and validity mask
                     ├── prepareRender  → blocked samples and continuous runs
                     └── prepareRaycast → hit distances and blocker identities
```

The application chooses the camera, solar directions, receiver domain, time order and attribution rule. Compute prepares geometry, runs the GPU operations and manages temporary buffers. The application can supply WGSL for a research-specific projection or reduction.

Run `node autk-compute/test/run-examples.mjs --source 46` to get a complete example.

## Combining pipelines

An indexed square fills a 2 × 2 camera image. A second square sits above it. Both use the same local coordinates. The identity camera makes the first square's depth equal to its Z coordinate. A real view can use a matrix from example 19.

```ts
function square(z: number): C.RayMesh {
  return {
    positions: new Float32Array([-1,-1,z, 1,-1,z, 1,1,z, -1,1,z]),
    indices: new Uint32Array([0,1,2, 0,2,3]), featureIndices: new Uint32Array([0,0]),
  };
}
const view = { width: 2, height: 2, camera: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] };
const up: C.Vector3 = [0,0,1];
```

### 45. Read the visible surface at each pixel

Request just the channels you need. Rows start at the upper left. Use validity to distinguish the background from feature zero. With layers, resolve a visible pixel through `p.features[p.featureId[i]]`.

```ts
const p = await engine.renderPipeline({
  mesh: square(0.25), ...view,
  output: ['position', 'normal', 'depth', 'featureId', 'valid'],
});
const [x, y, z] = p.position;
console.log([x,y,z,p.normal[2],p.depth[0],p.featureId[0],p.valid[0]]); // => [-0.5,0.5,0.25,1,0.25,0,1]
```

### 46. Use camera pixels as directional receivers

Keep positions and normals on the device. Bounds tell the renderer how to fit the projection. Only the four final counts come back to JavaScript.

```ts
const depth = await engine.prepareRender({ mesh: square(0.75) });
try {
  await engine.workspace(async gpu => {
    const p = await gpu.renderPipeline({
      mesh: square(0.25), ...view, output: ['position', 'normal', 'valid'],
    });
    const runs = await depth.runGpu(gpu, {
      receivers: { positions: p.position, normals: p.normal, valid: p.valid, bounds: [[-1,-1,0],[1,1,1]] },
      sampling: { type: 'directions', directions: [up] }, resolution: 32,
    });
    const counts = await gpu.map({ inputs: [runs], rows: runs.rows, cols: 1, kind: 'u32',
      body: 'return x0[row * 4u];' });
    console.log([...await gpu.read(counts)]); // => [1,1,1,1]
  });
} finally { await depth.dispose(); }
```

### 47. Trace camera rays and count hits by owner

Use `runGpu` for a matrix of hit records. A closest-hit row has six words, with distance bits at offset 4. Use `scatter` instead when only an aggregate matters. This example runs both alternatives for comparison.

```ts
const rays = await engine.prepareRaycast({ mesh: square(0.75) });
try {
  await engine.workspace(async gpu => {
    const p = await gpu.renderPipeline({
      mesh: square(0.25), ...view, output: ['position', 'valid'],
    });
    const options = { origins: p.position, valid: p.valid, query: { type: 'closest' },
      sampling: { type: 'direction', direction: up } } as const;
    const hits = await rays.runGpu(gpu, options);
    const distances = await gpu.map({ inputs: [hits], rows: hits.rows, cols: 1,
      body: 'return bitcast<f32>(x0[row*6u+4u]);' });
    const totals = await gpu.zeros(1, 1, 'u32');
    await rays.scatter(gpu, options, { inputs: [], outputs: [totals],
      body: 'atomicAdd(&out0[featureIndex], 1u);' });
    console.log([[...await gpu.read(distances)], (await gpu.read(totals))[0]]); // => [[0.5,0.5,0.5,0.5],4]
  });
} finally { await rays.dispose(); }
```

### 72. Combine two render passes in one workspace

Reuse the square across two views. Translating clip-space Z by 0.25 increases every depth value by 0.25 in this orthographic example. Both depth images and the difference image stay in GPU memory. Only the mean reaches JavaScript.

```ts
const scene = await engine.prepareRender({ mode: 'pixels', mesh: square(0.25) });
try {
  await engine.workspace(async gpu => {
    const shifted = [...view.camera];
    shifted[14] = 0.25;
    const a = await scene.runGpu(gpu, { ...view, output: ['depth'] });
    const b = await scene.runGpu(gpu, { ...view, camera: shifted, output: ['depth'] });
    const delta = await gpu.map({
      inputs: [a.depth, b.depth], rows: a.depth.rows, cols: 1,
      body: 'return x1[i] - x0[i];',
    });
    const mean = await gpu.reduce(delta, 'mean');
    console.log((await gpu.read(mean))[0]); // => 0.25
  });
} finally { await scene.dispose(); }
```

## Why do the application and the library have different jobs?

| Application | Compute supplies | The application decides |
| --- | --- | --- |
| [Urbane](../../../usecases/src/urbane/src/compute-impact.ts) | Class shares, object visibility and optional pixel coverage | Which observers to compare, which scene is the baseline and how to weight each indicator |
| [Shadows](../../../usecases/src/shadows/README.md) | Reusable depth scenes, ray hits, packed masks, reductions and ordered runs | Solar model, time windows, direction graph, clustering, attribution and interpretation of uncertainty |

For Urbane, keep potential occluders in the scene even if they are outside the set of objects being scored. A building that appears in 40 of 288 samples can occupy only 0.363% of all pixels. [See the controlled experiment](IMPLEMENTATION-REVIEW.md#urbane).

For Shadows, a hit identifies an obstruction on the modeled mesh. Crediting the nearest building or every blocker is a scientific choice. The [forward adapter](../../../usecases/src/shadows/src/compute-forward.ts) and [inverse adapter](../../../usecases/src/shadows/src/compute-inverse.ts) are experimental. The [reproduction plan](SHADOW-ACCRUAL-REPRODUCTION.md) distinguishes tested primitives from the remaining paper comparisons.

## How do I check my implementation?

1. Use a fixture with a known answer. The square above gives four valid pixels. The [viewport test](../../../usecases/test/shadows/shadow-profiler-viewport.webgpu.ts) uses a moving shadow boundary.
2. Check an independent reference. [Compare depths and CPU rays](IMPLEMENTATION-REVIEW.md#shadows) for ground, roofs and facades separately.
3. Keep the same input population, coordinate origin, camera and timeline across methods. Compare counts, continuous runs and truncation before interpreting a performance difference.
