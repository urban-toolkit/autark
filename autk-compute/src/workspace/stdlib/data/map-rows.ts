import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import { align, isFeatureStorage, orderOf, layoutOf, preserveOrder } from './feature-order';

export interface RowKernel {
    /** Each xN contains only the current observation's values. */
    inputs: readonly GpuMatrix[];
    /** Numerical model parameters c0, c1, ... shared by all observations. */
    constants?: readonly GpuMatrix[];
    cols: number;
    kind?: GpuMatrix['kind'];
    /** Return the requested component col of this observation. */
    body: string;
}

/** A row kernel receives fixed-width values. The caller cannot select the source or destination row. */
export async function mapRows(gpu: GpuWorkspace, { inputs, constants = [], cols, kind = 'f32', body }: RowKernel) {
    const first = inputs[0];
    if (!first || !Number.isSafeInteger(cols) || cols < 1)
        throw new Error('Expected input values and a positive output width.');
    if (constants.some(isFeatureStorage))
        throw new Error('Use inputs for identified data and constants for shared numerical parameters.');
    const layout = layoutOf(first);
    if (inputs.some(m => layoutOf(m) !== layout || m.rows !== first.rows))
        throw new Error('Incompatible feature layouts.');
    const ids = orderOf(first);
    const aligned = await Promise.all(inputs.map(matrix => align(gpu, matrix, ids)));
    const declaration = (m: GpuMatrix, i: number) => {
        const name = i < inputs.length ? 'x' + i : 'c' + (i - inputs.length);
        return `@group(0) @binding(${i}) var<storage, read> ${name}: array<${m.kind}>;`;
    };
    const all = [...aligned, ...constants];
    const type = (m: GpuMatrix) => `array<${m.kind},${m.cols}>`;
    const params = aligned.map((m, i) => `x${i}: ${type(m)}`).join(', ');
    const load = aligned.map((m, i) => `
        var v${i}: ${type(m)};
        for(var j=0u;j<${m.cols}u;j++){ v${i}[j]=x${i}[r*${m.cols}u+j]; }`).join('');
    const values = aligned.map((_, i) => 'v' + i).join(', ');
    const workgroups = Math.min(65535, Math.ceil(first.rows / 64));
    const shader = `
        ${all.map(declaration).join('\n')}
        @group(0) @binding(${all.length}) var<storage, read_write> result:array<${kind}>;
        fn evaluate(col:u32, ${params}, result:u32) -> ${kind} { ${body} }
        @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u) {
            ${constants.map((_, i) => `_ = arrayLength(&c${i});`).join('\n')}
            for(var r=id.x;r<${first.rows}u;r+=${workgroups * 64}u){
                ${load}
                for(var col=0u;col<${cols}u;col++){
                    result[r*${cols}u+col]=evaluate(col, ${values}, 0u);
                }
            }
        }`;
    const result = await gpu.dispatch({ shader, workgroups, inputs: all, rows: first.rows, cols, kind });
    return preserveOrder(result, first);
}
