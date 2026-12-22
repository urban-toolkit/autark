@group(0) @binding(1) var<storage,read_write> indices:array<u32>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id:vec3u, @builtin(num_workgroups) groups:vec3u) {
    let rows = params[2];
    let cols = params[3];
    // Inside-out Fisher-Yates. Each invocation owns an entire column.
    for (var col=id.x; col<cols; col+=groups.x*64u) {
        var draw = 0u;
        indices[col] = 0u;
        for (var row=1u; row<rows; row++) {
            let bound = row+1u;
            // Reject the incomplete residue classes before taking the remainder.
            let threshold = (0u-bound)%bound;
            var word = sampleWord(draw, col);
            draw++;
            while (word<threshold) {
                word = sampleWord(draw, col);
                draw++;
            }
            let j = word%bound;
            if (j!=row) { indices[row*cols+col] = indices[j*cols+col]; }
            indices[j*cols+col] = row;
        }
    }
}
