import type { GpuWorkspace, GpuMatrix } from '../../workspace';

/** Scan packed observations per row, least significant bit first. Out-of-range
 * indices break a run. Output columns are count, prefix, longest and suffix. */
export async function orderedRuns(gpu: GpuWorkspace, bits: GpuMatrix, order: GpuMatrix) {
    if (bits.kind !== 'u32' || order.kind !== 'u32' || order.cols !== 1)
        throw new Error('Expected packed u32 masks and a u32 sequence.');
    const result = await gpu.zeros(bits.rows, 4, 'u32');
    await gpu.scatter({
        inputs: [bits, order],
        outputs: [result],
        rows: bits.rows,
        body: `
            var total=0u;var prefix=0u;var longest=0u;var run=0u;
            for(var i=0u;i<${order.rows}u;i++){
                let j=x1[i];
                if(j/32u<${bits.cols}u && (x0[row*${bits.cols}u+j/32u] & (1u<<(j%32u)))!=0u){
                    total++;
                    run++;
                    longest=max(longest,run);
                    if(prefix==i){prefix++;}
                }else{run=0u;}
            }
            atomicStore(&out0[row*4u],total);
            atomicStore(&out0[row*4u+1u],prefix);
            atomicStore(&out0[row*4u+2u],longest);
            atomicStore(&out0[row*4u+3u],run);`,
    });
    return result;
}

/** Select rows in flattened index order or columns within each row. Invalid indices yield zeros. */
export function gather(gpu: GpuWorkspace, input: GpuMatrix, indices: GpuMatrix, axis: 'rows' | 'columns' = 'rows') {
    if (indices.kind !== 'u32' || (axis !== 'rows' && axis !== 'columns'))
        throw new Error('Expected u32 indices and a rows or columns axis.');
    const columns = axis === 'columns';
    if (columns && indices.rows !== input.rows) throw new Error('Expected one index row per input row.');
    return gpu.map({
        inputs: [input, indices],
        rows: columns ? input.rows : indices.rows * indices.cols,
        cols: columns ? indices.cols : input.cols,
        kind: input.kind,
        body: `let index=x1[${columns ? 'i' : 'row'}];
            if(index>=${columns ? input.cols : input.rows}u){return ${input.kind}(0);}
            return x0[${columns ? 'row' : 'index'}*${input.cols}u+${columns ? 'index' : 'col'}];`,
    });
}

export function transpose(gpu: GpuWorkspace, x: GpuMatrix) {
    return gpu.map({
        inputs: [x],
        rows: x.cols,
        cols: x.rows,
        kind: x.kind,
        body: `return x0[col*${x.cols}u+row];`,
    });
}
