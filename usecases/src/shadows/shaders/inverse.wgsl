// Inverse Shadow Accrual Maps (Section 5) — portable WGSL software ray traversal,
// bidirectional forward/backward endpoint projection with bounded source levels (l),
// packed u32 bitmask occupancy, and exact per-slice fallback for grazing angles.

struct Triangle {
    a: vec4f, // xyz = vertex A, w = sourceIndex (as f32)
    b: vec4f, // xyz = vertex B, w = unused
    c: vec4f, // xyz = vertex C, w = unused
}

struct Params {
    gridWidth: u32,
    gridHeight: u32,
    sliceCount: u32,
    triangleCount: u32,
    maxLevels: u32,
    _pad0: u32,
    _pad1: u32,
    _pad2: u32,
    originX: f32,
    originY: f32,
    cellWidth: f32,
    cellHeight: f32,
}

struct RunOutput {
    grossSlices: u32,
    prefixSlices: u32,
    longestSlices: u32,
    suffixSlices: u32,
}

const MAX_LEVELS_CAP: u32 = 8u;

fn intersectRayTriangle(
    ro: vec3f,
    rd: vec3f,
    a: vec3f,
    b: vec3f,
    c: vec3f,
) -> f32 {
    let e1 = b - a;
    let e2 = c - a;
    let p = cross(rd, e2);
    let det = dot(e1, p);
    if (abs(det) < 1e-9) { return -1.0; }
    let invDet = 1.0 / det;
    let tvec = ro - a;
    let u = dot(tvec, p) * invDet;
    if (u < 0.0 || u > 1.0) { return -1.0; }
    let q = cross(tvec, e1);
    let v = dot(rd, q) * invDet;
    if (v < 0.0 || u + v > 1.0) { return -1.0; }
    let dist = dot(e2, q) * invDet;
    if (dist > 1e-5) { return dist; }
    return -1.0;
}

// ── Pass 1: Bidirectional endpoint ray tracing & projection ──────────────────

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> triangles: array<Triangle>;
@group(0) @binding(2) var<storage, read> sliceDirs: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> occupancyBits: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> sourceHitCounts: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> saturatedCount: atomic<u32>;

fn projectEndpointHits(ro: vec3f, endpointDir: vec3f) {
    if (endpointDir.z <= 1e-5) { return; }

    var hitDists: array<f32, 8>;
    var hitSrc: array<u32, 8>;
    var hitCount: u32 = 0u;
    var overflowed = false;
    let maxL = min(params.maxLevels, MAX_LEVELS_CAP);

    for (var ti: u32 = 0u; ti < params.triangleCount; ti = ti + 1u) {
        let tri = triangles[ti];
        let dist = intersectRayTriangle(ro, endpointDir, tri.a.xyz, tri.b.xyz, tri.c.xyz);
        if (dist <= 0.0) { continue; }
        let srcId = u32(tri.a.w);

        // Deduplicate by sourceId, keeping the nearest hit per source.
        var existing: i32 = -1;
        for (var k: u32 = 0u; k < hitCount; k = k + 1u) {
            if (hitSrc[k] == srcId) {
                existing = i32(k);
                break;
            }
        }
        if (existing >= 0) {
            if (dist < hitDists[existing]) {
                hitDists[existing] = dist;
            }
        } else if (hitCount < maxL) {
            hitDists[hitCount] = dist;
            hitSrc[hitCount] = srcId;
            hitCount = hitCount + 1u;
        } else {
            overflowed = true;
            // Replace farthest stored source if this one is closer.
            var farIdx: u32 = 0u;
            for (var k: u32 = 1u; k < maxL; k = k + 1u) {
                if (hitDists[k] > hitDists[farIdx]) { farIdx = k; }
            }
            if (dist < hitDists[farIdx]) {
                hitDists[farIdx] = dist;
                hitSrc[farIdx] = srcId;
            }
        }
    }

    if (overflowed) {
        atomicAdd(&saturatedCount, 1u);
    }

    // Project each collected hit point P onto z = 0 along every slice direction d_s.
    for (var k: u32 = 0u; k < hitCount; k = k + 1u) {
        let hitPoint = ro + endpointDir * hitDists[k];
        if (hitPoint.z <= 0.0) { continue; }
        let srcId = hitSrc[k];

        for (var s: u32 = 0u; s < params.sliceCount; s = s + 1u) {
            let ds = sliceDirs[s].xyz;
            if (ds.z <= 1e-5) { continue; }
            let gx = hitPoint.x - hitPoint.z * (ds.x / ds.z);
            let gy = hitPoint.y - hitPoint.z * (ds.y / ds.z);
            let ix = i32(floor((gx - params.originX) / params.cellWidth));
            let iy = i32(floor((gy - params.originY) / params.cellHeight));
            if (ix >= 0 && ix < i32(params.gridWidth) && iy >= 0 && iy < i32(params.gridHeight)) {
                let targetIdx = u32(iy) * params.gridWidth + u32(ix);
                let prev = atomicOr(&occupancyBits[targetIdx], 1u << s);
                if ((prev & (1u << s)) == 0u) {
                    atomicAdd(&sourceHitCounts[srcId], 1u);
                }
            }
        }
    }
}

@compute @workgroup_size(64)
fn inverseProjectMain(@builtin(global_invocation_id) id: vec3u) {
    let total = params.gridWidth * params.gridHeight;
    if (id.x >= total) { return; }
    let ix = id.x % params.gridWidth;
    let iy = id.x / params.gridWidth;
    let rx = params.originX + (f32(ix) + 0.5) * params.cellWidth;
    let ry = params.originY + (f32(iy) + 0.5) * params.cellHeight;
    let ro = vec3f(rx, ry, 0.0);

    // Forward projection from interval start + backward projection from interval end.
    projectEndpointHits(ro, sliceDirs[0].xyz);
    if (params.sliceCount > 1u) {
        projectEndpointHits(ro, sliceDirs[params.sliceCount - 1u].xyz);
    }
}

// ── Exact per-slice fallback entry point (used at grazing elevations) ────────

@compute @workgroup_size(64)
fn exactSliceMain(@builtin(global_invocation_id) id: vec3u) {
    let total = params.gridWidth * params.gridHeight;
    if (id.x >= total) { return; }
    let ix = id.x % params.gridWidth;
    let iy = id.x / params.gridWidth;
    let rx = params.originX + (f32(ix) + 0.5) * params.cellWidth;
    let ry = params.originY + (f32(iy) + 0.5) * params.cellHeight;
    let ro = vec3f(rx, ry, 0.0);

    var bits: u32 = 0u;
    for (var s: u32 = 0u; s < params.sliceCount; s = s + 1u) {
        let ds = sliceDirs[s].xyz;
        if (ds.z <= 1e-5) { continue; }
        var nearestDist: f32 = 1e30;
        var nearestSrc: i32 = -1;
        for (var ti: u32 = 0u; ti < params.triangleCount; ti = ti + 1u) {
            let tri = triangles[ti];
            let dist = intersectRayTriangle(ro, ds, tri.a.xyz, tri.b.xyz, tri.c.xyz);
            if (dist > 0.0 && dist < nearestDist) {
                nearestDist = dist;
                nearestSrc = i32(tri.a.w);
            }
        }
        if (nearestSrc >= 0) {
            bits = bits | (1u << s);
            atomicAdd(&sourceHitCounts[u32(nearestSrc)], 1u);
        }
    }
    atomicOr(&occupancyBits[id.x], bits);
}

// ── Pass 2: Unpack S-bit occupancy bitmask into gross & continuous run stats ─

@group(0) @binding(0) var<uniform> resolveParams: Params;
@group(0) @binding(1) var<storage, read> resolvedBits: array<u32>;
@group(0) @binding(2) var<storage, read_write> runOutputs: array<RunOutput>;

@compute @workgroup_size(64)
fn resolveBitsMain(@builtin(global_invocation_id) id: vec3u) {
    let total = resolveParams.gridWidth * resolveParams.gridHeight;
    if (id.x >= total) { return; }
    let bits = resolvedBits[id.x];

    var gross: u32 = 0u;
    var prefix: u32 = 0u;
    var longest: u32 = 0u;
    var curRun: u32 = 0u;
    var stillPrefix = true;

    for (var s: u32 = 0u; s < resolveParams.sliceCount; s = s + 1u) {
        if ((bits & (1u << s)) != 0u) {
            gross = gross + 1u;
            curRun = curRun + 1u;
            if (stillPrefix) { prefix = curRun; }
            if (curRun > longest) { longest = curRun; }
        } else {
            stillPrefix = false;
            curRun = 0u;
        }
    }
    runOutputs[id.x] = RunOutput(gross, prefix, longest, curRun);
}
