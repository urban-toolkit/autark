// Forward Shadow Accrual Maps (Section 4) — tiled u32 atomic depth volume + staged resolve.
// Single instanced rasterization pass writes 24-bit monotonic depths across S time slices,
// followed by a compute resolve that outputs gross count and prefix/longest/suffix run stats.

struct SliceProjection {
    right: vec4f,      // xyz = basis right, w = centerX
    up: vec4f,         // xyz = basis up,    w = centerY
    sun: vec4f,        // xyz = unit sun,    w = zMax
    scale: vec4f,      // x = 2/width, y = 2/height, z = 1/depthRange, w = biasNormalized
}

struct Params {
    resolution: u32,
    sliceCount: u32,
    receiverCount: u32,
    _pad: u32,
}

struct ReceiverInput {
    pos: vec4f,        // xyz = rebased receiver position, w = unused
    normal: vec4f,     // xyz = receiver unit normal, w = 1 if normal check enabled else 0
}

struct RunOutput {
    grossSlices: u32,
    prefixSlices: u32,
    longestSlices: u32,
    suffixSlices: u32,
}

const DEPTH_SCALE: f32 = 16777215.0;
const DEPTH_CLEAR: u32 = 0xFFFFFFFFu;

// ── Pass 1: Clear atomic depth volume ────────────────────────────────────────

@group(0) @binding(0) var<storage, read_write> clearVolume: array<u32>;

@compute @workgroup_size(64)
fn clearMain(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= arrayLength(&clearVolume)) { return; }
    clearVolume[id.x] = DEPTH_CLEAR;
}

// ── Pass 2: Instanced rasterization across S slices into atomic depth volume ─

@group(0) @binding(0) var<storage, read> rasterSlices: array<SliceProjection>;
@group(0) @binding(1) var<uniform> rasterParams: Params;
@group(0) @binding(2) var<storage, read_write> atomicDepthVolume: array<atomic<u32>>;

struct RasterOut {
    @builtin(position) clipPos: vec4f,
    @location(0) @interpolate(flat) sliceIndex: u32,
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
    out.sliceIndex = sliceIndex;
    return out;
}

@fragment
fn rasterFragment(input: RasterOut) -> @location(0) vec4f {
    let res = rasterParams.resolution;
    let px = u32(clamp(floor(input.clipPos.x), 0.0, f32(res - 1u)));
    let py = u32(clamp(floor(input.clipPos.y), 0.0, f32(res - 1u)));
    let depthU32 = u32(clamp(input.clipPos.z, 0.0, 1.0) * DEPTH_SCALE);
    let idx = input.sliceIndex * res * res + py * res + px;
    atomicMin(&atomicDepthVolume[idx], depthU32);
    return vec4f(0.0);
}

// ── Pass 3: Resolve receivers across all S slices in one compute dispatch ────

@group(0) @binding(0) var<storage, read> resolveSlices: array<SliceProjection>;
@group(0) @binding(1) var<uniform> resolveParams: Params;
@group(0) @binding(2) var<storage, read> resolvedDepthVolume: array<u32>;
@group(0) @binding(3) var<storage, read> receivers: array<ReceiverInput>;
@group(0) @binding(4) var<storage, read_write> runOutputs: array<RunOutput>;

@compute @workgroup_size(64)
fn resolveMain(@builtin(global_invocation_id) id: vec3u) {
    if (id.x >= resolveParams.receiverCount) { return; }
    let rec = receivers[id.x];
    let res = resolveParams.resolution;
    let resF = f32(res);

    var gross: u32 = 0u;
    var prefix: u32 = 0u;
    var longest: u32 = 0u;
    var curRun: u32 = 0u;
    var stillPrefix = true;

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
            let px = u32(clamp(floor((ndcX * 0.5 + 0.5) * resF), 0.0, f32(res - 1u)));
            let py = u32(clamp(floor((0.5 - ndcY * 0.5) * resF), 0.0, f32(res - 1u)));
            let recDepth = clamp((sp.sun.w - lz) * sp.scale.z, 0.0, 1.0);
            let storedU32 = resolvedDepthVolume[s * res * res + py * res + px];
            if (storedU32 != DEPTH_CLEAR) {
                let storedDepth = f32(storedU32) / DEPTH_SCALE;
                if (recDepth > storedDepth + sp.scale.w) {
                    shaded = true;
                }
            }
        }

        if (shaded) {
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
