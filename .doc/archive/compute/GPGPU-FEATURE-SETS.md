# Who receives a result and which features can it read?

[Compute guide](../../next/05-COMPUTE.md) · [All examples](EXAMPLES.md) · [Shared setup](EXAMPLES.md#shared-setup) · [API reference](REFERENCE.md)

Run `node autk-compute/test/run-examples.mjs --source 07` from the repository root for a complete example. Replace `07` with any number below.

Start with one expression for a site's height. Then change the scope. The four sites have heights 2, 4, 10 and 12. The first pair belongs to district A and the second to district B.

| Question | Scope | Result |
| --- | --- | --- |
| What is twice each height? | `feature`, the default | Four site values, 4, 8, 20 and 24 |
| What is the total height in each district? | `group` | Two district totals, 6 and 22 |
| What is the total across all sites? | `collection` | One total, 28 |
| How tall is the first neighbor of each site? | `feature-set` | One answer per site, even for an empty neighbor list |

Use `variableMapping` to bind feature paths and `uniforms` for shared scalar values. The GPU runs the WGSL expression. Read the returned collection under `properties.compute`. For named image or tensor outputs use [a structured program](FIELDS.md).

## Feature calculations

TypeScript selects the inputs. WGSL describes what the GPU computes for one feature. `engine.gpgpuPipeline` and `new C.ComputeGpgpu().run` accept the same requests.

```ts
const rows = { collection: sites, variableMapping: { h: 'properties.height' } };
const readings = {
  ...sites, features: sites.features.map(f => ({
    ...f, properties: { pair: [3, 5], grid: [[1, 2], [3, 4]] },
  })),
};
```

### 07. Multiply each height by a shared scalar

Do I need to migrate code that already calls `ComputeGpgpu.run`? No. The engine delegates to that method. Here the same request goes through both entry points so you can compare their results. In an application, call either one once.

```ts
const request = {
  ...rows, scope: { type: 'feature' } as const, uniforms: { factor: 2 },
  wgslBody: 'return h * factor;', resultField: 'twice',
};
const a = await engine.gpgpuPipeline(request);
const b = await new C.ComputeGpgpu().run(request);
console.log([column(a, 'twice'), column(b, 'twice')]); // => [[4,8,20,24],[4,8,20,24]]
```

### 08. Return several fields in one pass

`OutputArray` follows the order of `outputColumns`. Read the returned features to see the new properties.

```ts
const out = await new C.ComputeGpgpu().run({
  ...rows, outputColumns: ['original', 'squared'],
  wgslBody: 'return OutputArray(h, h * h);',
});
console.log(column(out, 'squared')); // => [4,16,100,144]
```

### 09. Weight a per-feature array

Each row has its own pair. All rows share the same weights.

```ts
const out = await engine.gpgpuPipeline({
  collection: readings, variableMapping: { v: 'pair' }, attributeArrays: { v: 2 },
  uniformArrays: { weights: [0.25, 0.75] }, resultField: 'score',
  wgslBody: 'return v[0] * weights[0] + v[1] * weights[1];',
});
console.log(column(out, 'score')); // => [4.5,4.5,4.5,4.5]
```

### 10. Index a per-feature matrix and a shared matrix

Matrices use row-major order. The bottom-right value is 4. Multiply it by the first shared value, 2.

```ts
const out = await engine.gpgpuPipeline({
  collection: readings, variableMapping: { m: 'grid' },
  attributeMatrices: { m: { rows: 2, cols: 2 } },
  uniformMatrices: { scale: { data: [[2, 3]], cols: 2 } },
  wgslBody: 'return m[1u * m_cols + 1u] * scale[0];', resultField: 'scaled',
});
console.log(column(out, 'scaled')); // => [8,8,8,8]
```

### 11. Handle variable-length matrices

Use `rows: 'auto'` and check the row count before indexing an empty matrix.

```ts
const varying = { ...sites, features: sites.features.map((f,i) => ({
  ...f, properties: { samples: i === 0 ? [] : [[i, 9]] },
})) };
const out = await engine.gpgpuPipeline({
  collection: varying, variableMapping: { m: 'samples' },
  attributeMatrices: { m: { rows: 'auto', cols: 2 } }, resultField: 'first',
  wgslBody: 'if (m_rows == 0u) { return -1.0; } return m[0];',
});
console.log(column(out, 'first')); // => [-1,1,2,3]
```

### 12. Traverse GeoJSON geometry

Two disjoint line segments have lengths 3 and 4. Visiting each line node separately avoids measuring the gap. The same tree representation handles points, polygon rings, multipart geometries and nested collections. See the [node kinds](REFERENCE.md#geojson-geometry-in-wgsl).

```ts
const lines: FeatureCollection = { type: 'FeatureCollection', features: [{
  type: 'Feature', properties: {}, geometry: { type: 'MultiLineString',
    coordinates: [[[0,0],[3,0]], [[10,0],[10,4]]] },
}] };
const out = await engine.gpgpuPipeline({
  collection: lines, variableMapping: { g: 'geometry' }, resultField: 'length',
  wgslBody: `
    var total = 0.0;
    for (var n = g.index; n < g.next; n++) {
      let line = g_node(n);
      if (line.kind != 3u) { continue; }
      for (var p = line.pointStart; p + 1u < line.pointEnd; p++) {
        total += distance(g_points[p].xy, g_points[p + 1u].xy);
      }
    }
    return total;`,
});
console.log(column(out, 'length')); // => [7]
```

## Groups and relationships

With a reduction, `wgslBody` computes one value per member. Compute combines those values in parallel. Without a reduction, your group body can traverse members in order. The latter is useful when the formula depends on which member comes first.

A group produces one result per key. A feature set keeps one result per primary feature. Session IDs in a membership map are independent of row order.

```ts
const values = { collection: sites, variableMapping: { h: 'height' }, resultField: 'value' };
```

### 13. Reduce a whole collection

The mean is 28 / 4 = 7. `count` returns the number of rows. `any` and `all` treat a nonzero value as true.

```ts
const answers = [];
for (const reduction of ['sum','mean','min','max','count','any','all'] as const) {
  const out = await engine.gpgpuPipeline({
    ...values, scope: { type: 'collection' }, reduction, wgslBody: 'return h;',
  });
  answers.push(column(out, 'value')[0]);
}
console.log(answers); // => [28,7,2,12,4,1,1]
```

### 14. Sum heights by district

Group order follows the first appearance of each key. The first district comes from sites 11 and 12.

```ts
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'group', groupBy: 'district' },
  wgslBody: 'return h;', reduction: 'sum',
});
console.log([column(out, 'value'), out.features[0].properties!.sourceAutkIds]); // => [[6,22],[11,12]]
```

### 15. Write a custom group calculation

Omit `reduction` to run the body once per group. Subtract the first height from the last.

```ts
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'group', groupBy: 'district' },
  wgslBody: 'return hAt(groupSize - 1u) - hAt(0u);',
});
console.log(column(out, 'value')); // => [2,2]
```

### 16. Compare each site with one shared set

Omitting `members` makes all secondary features available to each primary feature. Here the last site is the reference.

```ts
const set = { collection: sites, variableMapping: { other: 'height' } };
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'return otherAt(setSize - 1u) - h;',
});
console.log(column(out, 'value')); // => [10,8,2,0]
```

### 17. Supply different neighbors for each site

An empty list explicitly means no neighbors. The order of each list determines who comes first.

```ts
const members = new Map([[11,[13,14]], [12,[]], [13,[11]], [14,[12]]]);
const set = { collection: sites, members, variableMapping: { neighbor: 'height' } };
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'if (setSize == 0u) { return -1.0; } return neighborAt(0u);',
});
console.log(column(out, 'value')); // => [10,-1,2,4]
```

### 18. Read a related array, matrix and geometry

Member access uses a member index and, for arrays and matrices, a flat element index. The first member contributes 2 + 3 + 2.

```ts
const set = {
  collection: { ...sites, features: sites.features.map(f => ({
    ...f, properties: { pair: [1,2], grid: [[3,4]] },
  })) },
  variableMapping: { v: 'pair', m: 'grid', g: 'geometry' },
  attributeArrays: { v: 2 }, attributeMatrices: { m: { rows: 1, cols: 2 } },
};
const out = await engine.gpgpuPipeline({
  ...values, scope: { type: 'feature-set', set },
  wgslBody: 'return vAt(0u, vLength(0u)-1u) + mAt(0u,0u) + g_points[gAt(0u).pointStart].z;',
});
console.log(column(out, 'value')); // => [7,7,7,7]
```

## Which IDs belong to the results?

A group is a newly created feature with null geometry. Its `properties.sourceAutkIds` identify contributors. Join results to polygons explicitly by the group key if you need district boundaries.

A related set preserves the primary features. Supply a membership entry for every primary `autkId`, including empty lists. Omit `members` only to expose the entire secondary collection to every primary. This can require N × M comparisons. The application can use DB to find neighbors before invoking Compute.

For memberships computed directly on the GPU, see [examples 39 and 40](WORKSPACE.md#39-reduce-fixed-groups-of-row-indices).
