import { featureRanks } from './feature-references';
import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import { weightMatrices, type GpuSpatialWeights } from '../spatial/weights';

/** Positive costs allow atomicMin on the u32 representation of nonnegative distances. */
export async function shortestPaths(gpu: GpuWorkspace, sources: GpuMatrix, graph: GpuSpatialWeights, single: boolean) {
    const { offsets, indices, values } = weightMatrices(graph);
    const rows = sources.rows;
    const edges = values.rows;
    if (
        sources.cols !== 1 ||
        offsets.rows !== rows + 1 ||
        offsets.cols !== 1 ||
        offsets.kind !== 'u32' ||
        indices.kind !== 'u32' ||
        indices.rows * indices.cols !== edges ||
        values.kind !== 'f32' ||
        values.cols !== 1
    )
        throw new Error('Expected source flags and aligned sparse edge costs.');
    const status = await gpu.zeros(2, 1, 'u32');
    await gpu.scatter({
        inputs: [sources, offsets, indices, values],
        outputs: [status],
        rows: Math.max(rows, edges),
        body: `
        if(row<${rows}u){
            let flag=f32(x0[row]);
            if(flag==1.0){atomicAdd(&out0[0],1u);}
            if((flag!=0.0 && flag!=1.0)||x1[row]>x1[row+1u]||x1[0]!=0u||x1[${rows}u]!=${edges}u){atomicStore(&out0[1],1u);}
        }
        if(row<${edges}u && (x2[row]>=${rows}u||x3[row]<=0.0||bitcast<u32>(x3[row])>=0x7f800000u)){
            atomicStore(&out0[1],1u);
        }`,
    });
    const [count, invalid] = await gpu.read(status);
    if (invalid) throw new Error('Expected binary flags and a valid graph with positive finite costs.');
    if (!count || (single && count !== 1))
        throw new Error(single ? 'Expected exactly one source.' : 'Expected at least one source.');
    const distance = await gpu.map({
        inputs: [sources],
        rows,
        cols: 1,
        kind: 'u32',
        body: 'return select(0xffffffffu,0u,f32(x0[i])==1.0);',
    });
    const visit = `
        let start=atomicLoad(&out0[row]);
        if(start==0xffffffffu){return;}
        let d=bitcast<f32>(start);
        for(var j=x0[row];j<x0[row+1u];j++){
            let dest=x1[j];
            let cost=bitcast<u32>(d+x2[j]);
    `;
    // A dispatch guarantees at least one more hop. Poll only the last pass of a batch.
    for (let step = 0; step < rows - 1;) {
        const passes = Math.min(8, rows - 1 - step);
        const changed = await gpu.zeros(1, 1, 'u32');
        for (let pass = 1; pass <= passes; pass++) {
            await gpu.scatter({
                inputs: [offsets, indices, values],
                outputs: [distance, changed],
                rows,
                body:
                    visit +
                    `
                let old=atomicMin(&out0[dest],cost);
                ${pass === passes ? 'if(cost<old){atomicStore(&out1[0],1u);}' : ''}
            }`,
            });
        }
        step += passes;
        const done = step === rows - 1 || !(await gpu.read(changed))[0];
        gpu.release(changed);
        if (done) break;
    }
    // Reconstruct after convergence. An equal-cost tie chooses the lowest predecessor ID.
    const ranks = await featureRanks(gpu, graph);
    const selected = await gpu.map({
        inputs: ranks ? [sources, ranks.rank] : [sources],
        rows,
        cols: 1,
        kind: 'u32',
        body: `return select(${rows}u,${ranks ? 'x1[row]' : 'row'},f32(x0[i])==1.0);`,
    });
    const overflow = await gpu.zeros(1, 1, 'u32');
    await gpu.scatter({
        inputs: [offsets, indices, values, ...(ranks ? [ranks.rank] : [])],
        outputs: [distance, selected, overflow],
        rows,
        body:
            visit +
            `
            let best=atomicLoad(&out0[dest]);
            if(cost==best){
                if(cost<=start||cost>=0x7f800000u){atomicStore(&out2[0],1u);}
                else {atomicMin(&out1[dest],${ranks ? 'x3[row]' : 'row'});}
            }
        }`,
    });
    if ((await gpu.read(overflow))[0])
        throw new Error('Rescale edge costs to preserve positive f32 distance increments.');
    const output = await gpu.map({
        inputs: [distance],
        rows,
        cols: 1,
        body: 'return select(bitcast<f32>(x0[i]),-1.0,x0[i]==0xffffffffu);',
    });
    const predecessor = ranks
        ? await gpu.map({
              inputs: [selected, await gpu.upload(ranks.order)],
              rows,
              cols: 1,
              kind: 'u32',
              body: `if (x0[i] == ${rows}u) { return ${rows}u; } return x1[x0[i]];`,
          })
        : selected;
    return { distance: output, predecessor };
}
