@group(0) @binding(1) var<storage,read_write> samples:array<f32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u, @builtin(num_workgroups) groups:vec3u) {
    let cols = params[3];
    for (var i=id.x; i<arrayLength(&samples); i+=groups.x*64u) {
        // Exactly representable fractions in [0, 1).
        samples[i] = f32(sampleWord(i/cols, i%cols) >> 8u) / 16777216.0;
    }
}
