override PROJECTIVE: bool = false;

struct SliceProjection {
    right: vec4f,      // xyz = basis right, w = centerX
    up: vec4f,         // xyz = basis up,    w = centerY
    sun: vec4f,        // xyz = unit sun,    w = zMax
    scale: vec4f,      // x = 2/width, y = 2/height, z = 1/depthRange, w = biasNormalized
    warp: mat3x3f,
}

struct Params {
    resolution: u32,
    sliceCount: u32,
    receiverCount: u32,
    processed: u32,
}

struct ReceiverInput {
    pos: vec4f,        // xyz = rebased receiver position, w = unused
    normal: vec4f,     // xyz = receiver unit normal, w = 1 if normal check enabled else 0
}

const DEPTH_SCALE: f32 = 16777215.0;
const DEPTH_CLEAR: u32 = 0u;

// Reversed depth plus one reserves zero for empty texels after clearBuffer.
@group(0) @binding(0) var<storage, read> rasterSlices: array<SliceProjection>;
@group(0) @binding(1) var<uniform> rasterParams: Params;
@group(0) @binding(2) var<storage, read_write> atomicDepthVolume: array<atomic<u32>>;

struct RasterOut {
    @builtin(position) clipPos: vec4f,
    @location(0) @interpolate(flat) sliceIndex: u32,
    @location(1) metricDepth: f32,
}

@vertex
fn rasterVertex(
    @location(0) position: vec3f,
    @builtin(instance_index) sliceIndex: u32,
) -> RasterOut {
    let sp = rasterSlices[sliceIndex];
    let lx = dot(position, sp.right.xyz);
    let ly = dot(position, sp.up.xyz);
    let lz = dot(position, sp.sun.xyz);

    let ndcX = (lx - sp.right.w) * sp.scale.x;
    let ndcY = (ly - sp.up.w) * sp.scale.y;
    let ndcZ = clamp((sp.sun.w - lz) * sp.scale.z, 0.0, 1.0);

    var out: RasterOut;
    out.clipPos = vec4f(ndcX, ndcY, ndcZ, 1.0);
    if (PROJECTIVE) {
        // Keep metric depth as a perspective-correct varying under the XY warp.
        let h = sp.warp * vec3f(ndcX, ndcY, 1.0);
        out.clipPos = vec4f(h.xy, 0.5 * h.z, h.z);
    }
    out.metricDepth = ndcZ;
    out.sliceIndex = sliceIndex;
    return out;
}

@fragment
fn rasterFragment(input: RasterOut) -> @location(0) vec4f {
    let res = rasterParams.resolution;
    let px = u32(clamp(floor(input.clipPos.x), 0.0, f32(res - 1u)));
    let py = u32(clamp(floor(input.clipPos.y), 0.0, f32(res - 1u)));
    let depth = select(input.clipPos.z, input.metricDepth, PROJECTIVE);
    let depthU32 = u32(clamp(depth, 0.0, 1.0) * DEPTH_SCALE);
    let idx = input.sliceIndex * res * res + py * res + px;
    atomicMax(&atomicDepthVolume[idx], 16777216u - depthU32);
    return vec4f(0.0);
}

// ── Pass 3: Resolve receivers across all S slices in one compute dispatch ────

@group(0) @binding(0) var<storage, read> resolveSlices: array<SliceProjection>;
@group(0) @binding(1) var<uniform> resolveParams: Params;
@group(0) @binding(2) var<storage, read> resolvedDepthVolume: array<u32>;
@group(0) @binding(3) var<storage, read> receivers: array<ReceiverInput>;
@group(0) @binding(4) var<storage, read_write> runOutputs: array<u32>;

@compute @workgroup_size(64)
fn resolveMain(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= resolveParams.receiverCount) { return; }
    let rec = receivers[id.x];
    if (rec.pos.w < 0.0) { return; }
    let res = resolveParams.resolution;
    let resF = f32(res);

    // Continue the ordered scan across batches, including runs spanning the seam.
    let stride = arrayLength(&runOutputs) / resolveParams.receiverCount;
    let row = id.x * stride;
    var gross = runOutputs[row];
    var prefix = runOutputs[row+1u];
    var longest = runOutputs[row+2u];
    var curRun = runOutputs[row+3u];
    var stillPrefix = prefix == resolveParams.processed;

    for (var s: u32 = 0u; s < resolveParams.sliceCount; s = s + 1u) {
        let sp = resolveSlices[s];
        var shaded = false;
        if (rec.normal.w > 0.5 && dot(rec.normal.xyz, sp.sun.xyz) <= 0.0) {
            shaded = true;
        } else {
            let lx = dot(rec.pos.xyz, sp.right.xyz);
            let ly = dot(rec.pos.xyz, sp.up.xyz);
            let lz = dot(rec.pos.xyz, sp.sun.xyz);
            let ndcX = (lx - sp.right.w) * sp.scale.x;
            let ndcY = (ly - sp.up.w) * sp.scale.y;
            var h = vec3f(ndcX, ndcY, 1.0);
            if (PROJECTIVE) { h = sp.warp * h; }
            if (!PROJECTIVE || (h.z > 0.0 && all(abs(h.xy) <= vec2f(h.z)))) {
                let px = u32(clamp(floor((h.x / h.z * 0.5 + 0.5) * resF), 0.0, f32(res - 1u)));
                let py = u32(clamp(floor((0.5 - h.y / h.z * 0.5) * resF), 0.0, f32(res - 1u)));
                let recDepth = clamp((sp.sun.w - lz) * sp.scale.z, 0.0, 1.0);
                let storedU32 = resolvedDepthVolume[s * res * res + py * res + px];
                if (storedU32 != DEPTH_CLEAR) {
                    let storedDepth = f32(16777216u - storedU32) / DEPTH_SCALE;
                    if (recDepth > storedDepth + sp.scale.w) {
                        shaded = true;
                    }
                }
            }
        }

        if (shaded) {
            if (stride > 4u) {
                let sampleIndex = resolveParams.processed+s;
                runOutputs[row+4u+sampleIndex/32u] |= 1u << (sampleIndex%32u);
            }
            gross = gross + 1u;
            curRun = curRun + 1u;
            if (stillPrefix) { prefix = curRun; }
            if (curRun > longest) { longest = curRun; }
        } else {
            stillPrefix = false;
            curRun = 0u;
        }
    }

    runOutputs[row] = gross;
    runOutputs[row+1u] = prefix;
    runOutputs[row+2u] = longest;
    runOutputs[row+3u] = curRun;
}
