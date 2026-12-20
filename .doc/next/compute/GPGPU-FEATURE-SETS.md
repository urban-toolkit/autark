# Computing over features, groups and related sets

[Compute roadmap](../05-COMPUTE.md) · [Capabilities and application review](COMPUTE-CAPABILITIES.md) · [Module interoperability](../analytical-workflows/MODULE-INTEROPERABILITY.md)

**Implementation for Groups B and C.** See the [public reference](../../../autk-compute/REFERENCE.md#gpgpu-scopes) for the release contract. The Shadows candidate-list example is a future experiment.

## 1. What changes

Separate **which features receive results** from **which features the shader can read**. A building may need a result computed from nearby trees. A neighborhood may need a result computed from all its buildings. These cases differ in both membership and output identity.

By default, [ComputeGpgpu](../../../autk-compute/src/compute-gpgpu.ts) generates a WGSL invocation per feature, dispatches workgroups of 64 and allocates one f32 per feature per output column. Results go into `properties.compute`. A feature can already carry arrays, matrices and [geometry](../../../autk-compute/src/pack-geometry.ts). Global `uniformArrays` and `uniformMatrices` use shared read-only storage. The feature-set scope now packs related inputs on behalf of the application.

| Scope | Read by one logical computation | Output rows | Example |
| --- | --- | --- | --- |
| `feature` | Current row and globals | Each input feature | Building volume |
| `group` | Members of one group | Each distinct group | Volume per neighborhood |
| `collection` | All input features | One aggregate | Maximum height |
| `feature-set` | Current row and its related features | Each primary feature | Closest candidate tree |

A logical computation describes the answer requested. A parallel reduction may use several workgroups and dispatches to produce it.

## 2. Feature scope preserves existing calls

This example works today. Omitting `scope` must remain equivalent to `scope: { type: 'feature' }`. Existing shaders, result columns, geometry and top-level session IDs retain their behavior.

```ts
const compute = new ComputeGpgpu()

const volumes = await compute.run({
  collection: buildings,
  variableMapping: { height: 'height', area: 'area' },
  wgslBody: 'return height * area;',
  resultField: 'volume',
})
```

The example estimates a simple prism volume with height in meters and footprint area in square meters.

## 3. Group scope creates one result per key

```ts
const neighborhoods = await compute.run({
  collection: buildings,
  scope: { type: 'group', groupBy: 'neighborhood_id' },
  variableMapping: { height: 'height', area: 'area' },
  wgslBody: `
    var volume = 0.0;
    for (var i = 0u; i < groupSize; i++) {
      volume += heightAt(i) * areaAt(i);
    }
    return volume;
  `,
  resultField: 'volume',
})
```

Here `groupSize` and the generated accessors address only the current group. The caller controls the formula. For a simple sum, prefer the parallel version in section 6.

Return a FeatureCollection of aggregate rows. A neighborhood key does not establish a boundary geometry. The application can join the result to neighborhood polygons by key.

```ts
const example = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature', autkId: 0, geometry: null,
      properties: { neighborhood_id: 'A', sourceAutkIds: [10, 11], compute: { volume: 125000 } },
    },
    {
      type: 'Feature', autkId: 1, geometry: null,
      properties: { neighborhood_id: 'B', sourceAutkIds: [12], compute: { volume: 98000 } },
    },
  ],
}
```

Aggregate IDs belong to the output collection. Read contributing source IDs from `properties.sourceAutkIds`. Groups follow first-seen order. Missing keys are rejected and numeric and string keys remain distinct.

## 4. Collection scope is one logical group

```ts
const city = await compute.run({
  collection: buildings,
  scope: { type: 'collection' },
  variableMapping: { height: 'height' },
  wgslBody: `
    var highest = heightAt(0u);
    for (var i = 1u; i < groupSize; i++) {
      highest = max(highest, heightAt(i));
    }
    return highest;
  `,
  resultField: 'maximumHeight',
})
```

This example assumes a nonempty collection of finite heights. Guard empty inputs before invoking a body that reads the first member. A sequential scan in one invocation illustrates the accessor contract. For a large collection, map height per feature and request `reduction: 'max'`.

## 5. Feature-set scope preserves primary identities

For each building, compute the distance to the closest candidate tree. Coordinates here are projected point coordinates in meters. The result measures point-to-point distance.

```ts
// Keys are building autkIds. Values are tree autkIds in the secondary collection.
const neighbors = new Map([
  [10, [101, 102, 103]],
  [11, [102, 105]],
  [12, [106, 107, 108]],
])

const distances = await compute.run({
  collection: buildings,
  scope: {
    type: 'feature-set',
    set: {
      collection: trees,
      members: neighbors,
      variableMapping: { treeX: 'x', treeY: 'y' },
    },
  },
  variableMapping: { buildingX: 'x', buildingY: 'y' },
  wgslBody: `
    if (setSize == 0u) { return -1.0; }
    let building = vec2f(buildingX, buildingY);
    var nearest = 1e30;
    for (var i = 0u; i < setSize; i++) {
      let tree = vec2f(treeXAt(i), treeYAt(i));
      nearest = min(nearest, distance(building, tree));
    }
    return nearest;
  `,
  resultField: 'nearestTree',
})
```

The example uses −1 for an empty candidate list because valid distances are nonnegative. The application chooses this convention. A missing membership entry needs an explicit policy. It must never silently expand to the entire collection.

Omit `members` to expose the entire secondary collection to every primary row. Reuse the same source collection on both sides for peer comparisons. Specify whether self should participate through membership. Upload shared attributes once. An unrestricted scan still performs up to N × M comparisons for N primary and M secondary rows.

### Module responsibilities

| Task | Owner |
| --- | --- |
| Find relevant trees within a radius or compute ordinary grouped statistics | DB, when available |
| Define feature identity, collection and selection conventions | Core |
| Supply memberships from DB results, a file, selections or another algorithm | Application |
| Resolve session IDs to dense slots, pack data and execute custom numerical work | Compute |
| Propagate results, handle stale memberships and coordinate Map and Plot | Application |

Use SQL directly for a simple sum, average, filter or nearest-neighbor query when it already answers the question. GPU sets are useful when the relationship feeds a custom formula, simulation or intersection kernel. Compute must work without DB, Map, Plot or UI.

## 6. Parallel reductions

```ts
const volumesByArea = await compute.run({
  collection: buildings,
  scope: { type: 'group', groupBy: 'neighborhood_id' },
  variableMapping: { height: 'height', area: 'area' },
  wgslBody: 'return height * area;',
  reduction: 'sum',
  resultField: 'volume',
})
```

With a reduction, invoke the body per member and combine the resulting values per group or collection. Without a reduction, the group body controls the scan and returns one result. Keep the two shader signatures explicit in validation and documentation. Arbitrary WGSL loops cannot automatically be parallelized.

| Candidate operation | Combination rule | Contract to pin |
| --- | --- | --- |
| `sum`, `mean` | Add partial sums and carry counts for means | Precision, empty input and nonfinite values |
| `min`, `max` | Merge partial extrema | Empty input and missing values |
| `count` | Add member counts | Count members or matching predicates explicitly, preserve integer precision |
| `any`, `all` | Combine predicate results with OR or AND | Boolean representation and empty-set identities |

Test unequal group sizes, groups crossing dispatch boundaries, negative values, repeated membership and multi-column results. Floating-point sums can change with evaluation order. Compare against CPU references with documented tolerances. Avoid encoding large identities or exact counters as f32.

The render pipeline may reuse reduction helpers where the operations match. For ordered occupancy, carry length, prefix, suffix and longest run across consecutive batches. Merging two runs must consider the left suffix plus the right prefix. Reset only at explicit boundaries. An unordered sum cannot recover continuity.

## 7. GPU representation and implementation

A compact offset table and member buffer support overlapping and variable-size sets. These numbers are **dense secondary row indices after resolving session IDs**.

| Group | Dense rows | Half-open interval |
| --- | --- | --- |
| A | 2, 5, 8 | [0, 3) |
| B | 1, 4 | [3, 5) |
| C | 3, 5, 6, 9 | [5, 9) |

```ts
const offsets = new Uint32Array([0, 3, 5, 9])
const members = new Uint32Array([2, 5, 8, 1, 4, 3, 5, 6, 9])
```

```wgsl
let start = offsets[groupIndex];
let end = offsets[groupIndex + 1u];
for (var i = start; i < end; i++) {
    let featureIndex = members[i];
    // Read mapped attributes or geometry by the resolved row index.
}
```

A generated accessor for local index i resolves `members[start + i]`. Repeated offsets represent empty sets. The same row can participate in several groups without duplicating its attribute buffers. When all targets share one collection, index it directly without storing repeated membership lists.

1. Extend [parameter types](../../../autk-compute/src/api.ts) with a discriminated scope and compatible reductions. Preserve omitted-scope calls through both public entry points.
2. Resolve each collection with [Core feature identity](../../../autk-core/src/feature-identity.ts). Validate unknown IDs, duplicates, missing entries, ordering and index bounds. Rebuild dense mappings when rows change.
3. Separate input count, logical result count and GPU dispatch size in the [pipeline](../../../autk-compute/src/compute-gpgpu.ts). Keep scalar, array, matrix, global and geometry bindings available. Reject generated name collisions.
4. Bind offsets and members as read-only storage. Check device limits and split work without dropping or double-counting contributions. Preserve input order for custom loops.
5. Reconstruct primary or aggregate features as appropriate. Verify provenance, reordered nonconsecutive IDs, shared members, empty collections, split batches, device loss and shader failures. Benchmark packing and readback alongside GPU work.

## 8. Shadows and other consumers

For a receiver-to-source ray, the primary features are receiver points. The related set contains candidate triangles. A candidate map can exclude triangles that provably cannot intersect the ray. Keep source ownership separate from triangle identity.

```ts
const hits = await compute.run({
  collection: receivers,
  scope: {
    type: 'feature-set',
    set: {
      collection: triangles,
      members: candidateTriangles,
      variableMapping: { triangle: 'geometry' },
    },
  },
  variableMapping: { receiver: 'geometry' },
  uniforms: { sunX: direction[0], sunY: direction[1], sunZ: direction[2] },
  wgslBody: intersectionShader,
  outputColumns: ['blocked', 'distance'],
})
```

This is an interface sketch for a small fixture. At city scale, benchmark packed Core meshes and receiver buffers before creating one feature per triangle. The shader must return both requested columns. Fixed columns cover a hit flag and distance. Returning an arbitrary number of source hits needs a separate bounded or variable-length representation with explicit overflow handling.

This supports the intersection stage of [inverse accrual](../../../usecases/src/shadows/src/compute-inverse.ts). Temporal projection, source levels, occupancy buffers and multiple passes remain separate work. [Forward accrual](../../../usecases/src/shadows/src/compute-forward.ts) uses rasterization and belongs to the render track. Keep the choice of sample times, solar model, scenario comparison and attribution rules in Shadows.
