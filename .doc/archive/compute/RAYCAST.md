# What blocks a ray?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 30` from the repository root for a complete example. Replace `30` with any number below.

Use `engine.raycastPipeline` for one query. For many queries against the same geometry, call `engine.prepareRaycast` once and dispose of the scene after the last query. The standalone equivalent is `new ComputeRaycast().prepare`.

| Question | Query | What to inspect |
| --- | --- | --- |
| Is anything in the way? | `any` | A hit or a miss. Traversal can stop at the first intersection encountered. |
| What is the nearest obstruction? | `closest` | The nearest distance and owner |
| Which objects obstruct this direction? | `all` with `distinctBy: 'feature'` | Hits ordered by distance and a truncation flag |

A building may contain many triangles. In example 32, one ray intersects three triangles but only two owners. A bounded list with `truncated[row]` set is incomplete. Increase the limit and retry before reporting an exhaustive attribution.

## Ray queries

Three triangles sit at heights 1, 2 and 3. The first two belong to the same feature. The two rays start underneath and outside the stack respectively. Packed positions use local coordinates.

```ts
const triangles: C.RayMesh = {
  positions: new Float32Array([1,2,3].flatMap(z => [-1,-1,z, 1,-1,z, 0,1,z])),
  featureIndices: new Uint32Array([7,7,9]), partIndices: new Uint32Array([0,1,0]),
};
const origins = new Float32Array([0,0,0, 3,0,0]);
const sampling = { type: 'direction', direction: [0,0,1] } as const;
```

### 30. Ask whether any object blocks a ray

Use `raycastPipeline` for a single query. The engine releases its temporary scene automatically. Use `any` for a yes or no question. The first intersection found by traversal need not be the nearest one.

```ts
const r = await engine.raycastPipeline({
  mesh: triangles, origins, sampling, query: { type: 'any' },
});
console.log([...r.counts]); // => [1,0]
```

### 31. Find the closest hit in a distance range

For repeated queries, prepare once and dispose after the last call. Skip the first triangle here. The hit also exposes its position, geometric normal and original triangle index.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({ origins, sampling, minDistance: 1.5, maxDistance: 2.5,
    query: { type: 'closest' } });
  const hit = r.hit(0)!;
  console.log([hit.distance, hit.featureIndex, hit.partIndex, hit.triangleIndex, hit.normal[2]]); // => [2,7,1,1,1]
} finally { await scene.dispose(); }
```

### 32. Keep multiple hits and detect truncation

The triangle query hits its limit at two. The feature query keeps the nearest hit per owner and reaches feature 9. Always inspect truncation before treating a result as complete.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const all = await scene.run({ origins, sampling, query: { type: 'all', maxHits: 2 } });
  const owners = await scene.run({ origins, sampling,
    query: { type: 'all', maxHits: 2, distinctBy: 'feature' } });
  console.log([all.truncated[0], all.hit(0,1)!.distance, owners.truncated[0], owners.hit(0,1)!.distance]); // => [1,2,0,3]
} finally { await scene.dispose(); }
```

### 33. Stop at a target point

The segment ends halfway to the first triangle.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({ origins, query: { type: 'any' },
    sampling: { type: 'target', target: [0,0,0.5] } });
  console.log([...r.counts]); // => [0,0]
} finally { await scene.dispose(); }
```

### 34. Evaluate several directions and customize the hit value

The result has one row per origin and direction, ordered by origin first. Return the hit height or −1 for a miss.

```ts
const scene = await engine.prepareRaycast({ mesh: triangles });
try {
  const r = await scene.run({
    origins, query: { type: 'closest' },
    sampling: { type: 'directions', directions: [[0,0,1],[0,0,-1]] },
    wgslBody: 'return select(-1.0, hit.position.z, hit.found);',
  });
  console.log([[...r.blockedCounts], [...r.values]]); // => [[1,0],[1,-1,-1,-1]]
} finally { await scene.dispose(); }
```

### 35. Identify the blocker from GeoJSON

A polygon on the ground has ID 88. A point directly above it has ID 77. The query preserves the observer's ID and reports the blocker separately.

```ts
const park: Identified = { type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 88, properties: {}, geometry: { type: 'Polygon',
    coordinates: [[[99,99],[101,99],[101,101],[99,101],[99,99]]] },
}] };
const observers: Identified<Point> = { type: 'FeatureCollection', features: [{
  type: 'Feature', autkId: 77, properties: {}, geometry: { type: 'Point', coordinates: [100,100,5] },
}] };
const r = await engine.raycastPipeline({
  coordinateOrigin: [100,100], layers: [{ id: 'green', type: 'parks', collection: park }],
  origins: observers, query: { type: 'closest' }, sampling: { type: 'direction', direction: [0,0,-1] },
});
const row = r.collection!.features[0];
console.log([Reflect.get(row, 'autkId'), row.properties!.compute.raycast.autkId, r.hit(0)!.layerId]); // => [77,88,"green"]
```

**Next** · [Hit buffers and GPU scatter](REFERENCE.md#custom-processing-and-gpu-composition) · [Count intersections by owner](COMPUTE-CAPABILITIES.md#47-trace-camera-rays-and-count-hits-by-owner)
