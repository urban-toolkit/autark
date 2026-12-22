# How much of the scene is visible?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 21` from the repository root for a complete example. Replace `21` with any number below.

Choose the measurement before the shader. For a camera, `engine.renderPipeline` and `new ComputeRender().run` return measurements per viewpoint. For a set of receivers facing a direction, `engine.prepareRender` creates a reusable depth scene.

| Question | Measurement | Example |
| --- | --- | --- |
| How much of the image is sky or buildings? | Pixel share per class | 20 |
| How often does a building appear? | Samples containing at least one visible pixel divided by all samples | 21 |
| How much space does that building occupy? | Visible object pixels divided by all tile pixels across samples | 22 |
| Was a particular point blocked from a given direction? | Per-receiver depth comparison | 25 |

**The same building can be visible 100% of the time and cover just 6.25% of the image.** Examples 21 and 22 use the same camera. One counts views. The other counts pixels.

## Cameras and visibility

A camera at 50 m looks down at a square building with a 20 m side and a 10 m roof. At a distance of 40 m and a 90° field of view, the image spans 80 m. The roof fills one quarter of its width and one sixteenth of its area. All coordinates are in the same local meter frame.

```ts
const buildings: Identified = { type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 21, properties: { height: 10, name: 'Hall' },
  geometry: { type: 'Polygon', coordinates: [[[-10,-10],[10,-10],[10,10],[-10,10],[-10,-10]]] },
}] };
const eye: FeatureCollection<Point> = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0,0,50] },
}] };
const layer: C.RenderLayer = { id: 'city', type: 'buildings', collection: buildings };
const view = {
  layers: [layer], tileSize: 32, coordinateOrigin: [0,0] as [number,number],
  viewpoints: { collection: eye, strategy: { type: 'centroid' as const }, sampling: { pitchDeg: -90 } },
  camera: { fov: 90, clip: { near: 1, far: 100 } },
};
```

### 19. Generate camera origins, directions and matrices

Four directions at each origin produce four 4×4 matrices. The final three arguments are field of view, near plane and far plane.

```ts
const origins = C.generateViewOrigins(eye);
const samples = C.expandCameraSamples(origins, { directions: 4, azimuthOffsetDeg: 45, pitchDeg: -30 });
const matrices = C.buildCameraMatrices(samples, [0,0], 90, 1, 100);
console.log([origins.length, samples.length, matrices.length]); // => [1,4,64]
```

### 20. Measure pixel shares by class

The background bucket counts pixels that saw no geometry. Its interpretation depends on the camera.

```ts
const out = await engine.renderPipeline({
  ...view, aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'empty' },
});
const { buildings: roof, empty } = column(out, 'render')[0].classes;
console.log([roof, empty]); // => [0.0625,0.9375]
```

### 21. Measure object visibility

Use the layer ID and session ID to find the object. A sample counts as a hit if any pixel saw the object.

```ts
const out = await new C.ComputeRender().run({ ...view, aggregation: { type: 'objects' } });
const hall = column(out, 'render')[0].objects['city:21'];
console.log([hall.visible, hall.sampleRatio]); // => [true,1]
```

### 22. Count visible pixels and choose an object key

The building appears in the only sample but occupies just 64 of its 1,024 pixels.

```ts
const out = await engine.renderPipeline({
  ...view, layers: [{ ...layer, objectIdProperty: 'name', buildingHeightScale: 1 }],
  aggregation: { type: 'objects', coverage: 'tile-pixels' },
});
const c = column(out, 'render')[0].objects['city:Hall'].coverage;
console.log([c.visiblePixels, c.totalPixels, c.fraction]); // => [64,1024,0.0625]
```

### 23. Generate viewpoints at building windows

Each window has a new session ID. The parent ID links it to its building. Each window samples three outward directions.

```ts
const out = await engine.renderPipeline({
  ...view, viewpoints: { collection: buildings, strategy: { type: 'building-windows', floors: 2 } },
  aggregation: { type: 'classes' },
});
const windowRow = out.features[0].properties!;
console.log([windowRow.sourceAutkId, windowRow.compute.render.sampleCount]); // => [21,3]
```

### 24. Render flat layers and lines

Here each role uses the same footprint or centerline in a separate pass. Specify a semantic role when its meaning matters. A simple polygon or polyline can also be inferred from its geometry.

```ts
const line: FeatureCollection = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-10,0],[10,0]] },
}] };
const visible = [];
for (const type of ['polygons','surface','water','parks','roads','polylines'] as const) {
  const collection = type === 'roads' || type === 'polylines' ? line : buildings;
  const out = await engine.renderPipeline({
    ...view, layers: [{ id: 'test', type, collection, polylinesWidth: 8 }],
    aggregation: { type: 'classes' },
  });
  visible.push(column(out, 'render')[0].classes[type] > 0);
}
console.log(visible); // => [true,true,true,true,true,true]
```

## Directional rendering

Use depth sampling to test many receivers. A depth value is sampled at a raster location. Thin objects, near-contact surfaces and steep projections can disagree with geometric intersections. [Compare the Manhattan measurements](IMPLEMENTATION-REVIEW.md#shadows) before using these masks for individual roofs.

A horizontal triangle floats one meter above the first point. The second point is well outside it. Directions point from the receiver toward the source. Reuse a prepared scene across calls and dispose of it when finished.

```ts
const mesh = { positions: new Float32Array([-1,-1,1, 1,-1,1, 0,1,1]) };
const receivers = new Float32Array([0,0,0, 3,0,0]);
const up: C.Vector3 = [0,0,1];
const down: C.Vector3 = [0,0,-1];
```

### 25. Test one direction

One byte per receiver tells you whether it is blocked. The bias is a distance in meters.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const out = await scene.run({
    sampling: { type: 'directions', directions: [up] }, resolution: 64, biasMeters: 0.01,
  });
  console.log([...out.blocked!]); // => [1,0]
} finally { await scene.dispose(); }
```

### 26. Include surface orientation

Supplying a downward normal for the second point marks it as facing away from the source, even in open space.

```ts
const scene = await engine.prepareRender({ mesh, receivers, normals: new Float32Array([...up, ...down]) });
try {
  const out = await scene.run({ sampling: { type: 'directions', directions: [up] } });
  console.log([...out.blocked!]); // => [1,1]
} finally { await scene.dispose(); }
```

### 27. Track masks and uninterrupted runs across batches

The first receiver sees the sequence 1, 1, 0, 1. Count is 3, the initial run is 2, the longest run is 2 and the final run is 1.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directions', directions: [up,up,down,up] },
    resolution: 64, maxSlicesPerBatch: 1, output: 'masks',
  });
  console.log([r.masks!.map(m => m[0]),r.count[0],r.prefix[0],r.longestRun[0],r.suffix[0]]); // => [[1,1,0,1],3,2,2,1]
} finally { await scene.dispose(); }
```

### 28. Interpolate an interval on one projection plane

The default includes the end direction. Use `includeEnd: false` to reserve the endpoint for the next interval. All four directions still intersect the triangle.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directional-interval', start: up, end: [0.1,0,1], samples: 4, includeEnd: false },
  });
  console.log([...r.count]); // => [4,0]
} finally { await scene.dispose(); }
```

### 29. Apply a projective transform

A column-major 3×3 matrix warps the fitted XY plane. Supply a constant matrix or a function. Here the second slice moves entirely out of view.

```ts
const scene = await engine.prepareRender({ mesh, receivers });
try {
  const r = await scene.run({
    sampling: { type: 'directions', directions: [up,up] },
    projection: ({ index }) => [0.7,0,0.1, 0,0.7,0, 3*index,0,1],
  });
  console.log([...r.count]); // => [1,0]
} finally { await scene.dispose(); }
```

**Next** · [Identify an occluder](RAYCAST.md) · [Reuse visible camera pixels as receivers](COMPUTE-CAPABILITIES.md)
