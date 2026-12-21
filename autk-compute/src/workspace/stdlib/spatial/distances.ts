import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export function squaredDistance(input: GpuMatrix, reference: GpuMatrix) {
    if (input.kind !== 'f32' || reference.kind !== 'f32' || input.cols !== reference.cols)
        throw new Error('Expected f32 query and reference matrices of equal width.');
    return `
        var score=0.0;
        for(var j=0u; j<${input.cols}u; j++){
            let delta=x0[row*${input.cols}u+j]-x1[c*${input.cols}u+j];
            score+=delta*delta;
        }`;
}

export function squaredDistances(gpu: GpuWorkspace, input: GpuMatrix, reference: GpuMatrix, indices?: GpuMatrix) {
    const distance = squaredDistance(input, reference);
    if (indices ? indices.kind !== 'u32' || indices.rows !== input.rows : input.rows !== reference.rows)
        throw new Error('Expected aligned rows or one row of u32 indices per query.');
    return gpu.map({
        inputs: indices ? [input, reference, indices] : [input, reference],
        rows: input.rows,
        cols: indices?.cols ?? 1,
        body: `let c=${indices ? 'x2[i]' : 'row'};
            if(c>=${reference.rows}u){return bitcast<f32>(0x7f7fffffu);}
            ${distance}
            return score;`,
    });
}
