import type { GpuMatrix, GpuWorkspace } from '../../workspace';
import { adjacency, checkMask, type Neighborhood } from './neighborhood';

/** Weak components of the induced graph. Every link goes from a larger ID to a smaller
 * one. If a concurrent union already linked the higher ID, join the two lower IDs
 * as well. The representative is always the smallest original row in the component. */
export async function connectedComponents(gpu: GpuWorkspace, graph: Neighborhood, mask?: GpuMatrix) {
    const { rows, inputs, bounds, indices } = adjacency(graph);
    checkMask(mask, rows);
    if (rows > 2 ** 24) throw new RangeError('Component labels require at most 2^24 rows.');
    const flags = 'x' + inputs.length;
    if (mask) inputs.push(mask);
    const parents = await gpu.map({ inputs: [], rows, cols: 1, kind: 'u32', body: 'return row;' });
    await gpu.scatter({
        inputs,
        outputs: [parents],
        rows,
        body: `
        ${mask ? 'if(' + flags + '[row]==0u){return;}' : ''}
        ${bounds}
        for(var j=begin;j<end;j++){
            var a=row;
            var b=${indices}[j];
            if(b>=${rows}u${mask ? ' || ' + flags + '[b]==0u' : ''}){continue;}
            while(a!=b){
                let hi=max(a,b);let lo=min(a,b);
                let old=atomicMin(&out0[hi],lo);
                if(old==hi){break;}
                a=old;b=lo;
            }
        }`,
    });
    // A separate pass ensures all unions are complete before paths are compressed.
    await gpu.scatter({
        inputs: [],
        outputs: [parents],
        rows,
        body: `
        var p=row;
        loop {
            let parent=atomicLoad(&out0[p]);
            if(parent==p){break;}
            let next=atomicLoad(&out0[parent]);
            atomicMin(&out0[p],next);
            p=next;
        }
        atomicStore(&out0[row],p);`,
    });
    const roots = await gpu.map({
        inputs: mask ? [parents, mask] : [parents],
        rows,
        cols: 1,
        kind: 'u32',
        body: `return u32(x0[row]==row${mask ? ' && x1[row]!=0u' : ''});`,
    });
    const rank = await gpu.scan(roots, { exclusive: true });
    return gpu.map({
        inputs: mask ? [parents, rank, mask] : [parents, rank],
        rows,
        cols: 1,
        body: `${mask ? 'if(x2[row]==0u){return -1.0;}' : ''}return f32(x1[x0[row]]);`,
    });
}
