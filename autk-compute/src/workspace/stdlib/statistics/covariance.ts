import type { GpuMatrix, GpuWorkspace } from '../../workspace';

export interface CovarianceOptions {
    /** Skip centering if the caller already has centered observations. */
    centered?: boolean;
    /** Sample covariance divides by n - 1. Use false for population covariance. */
    sample?: boolean;
}

// Parallel reduction per column pair. Mirror the upper triangle exactly.
export async function covariance(
    gpu: GpuWorkspace,
    input: GpuMatrix,
    { centered = false, sample = true }: CovarianceOptions,
) {
    const { rows, cols } = input;
    if (input.kind !== 'f32' || (sample && rows < 2))
        throw new Error('Sample covariance requires at least two f32 rows.');
    const x = centered ? input : (await gpu.moments(input)).centered;
    const workgroups = Math.min(cols * cols, 65535);
    const shader = `
        @group(0) @binding(0) var<storage,read> x:array<f32>;
        @group(0) @binding(1) var<storage,read_write> cov:array<f32>;
        var<workgroup> partial:array<f32,64>;
        @compute @workgroup_size(64) fn main(@builtin(workgroup_id) id:vec3u, @builtin(local_invocation_index) lane:u32){
            for(var cell=id.x;cell<${cols * cols}u;cell+=${workgroups}u){
                let a=cell/${cols}u;
                let b=cell%${cols}u;
                if(a>b){continue;}
                var sum=0.0;
                for(var i=lane; i<${rows}u;i+=64u){
                    sum+=x[i*${cols}u+a]*x[i*${cols}u+b];
                }
                partial[lane]=sum;
                workgroupBarrier();
                for(var step=32u; step>0u; step/=2u){
                    if(lane<step){partial[lane]+=partial[lane+step];}
                    workgroupBarrier();
                }
                if(lane==0u){
                    let v=partial[0]/${rows - Number(sample)}.0;
                    cov[cell]=v;
                    cov[b*${cols}u+a]=v;
                }
                workgroupBarrier();
            }
        }`;
    return gpu.dispatch({ inputs: [x], shader, rows: cols, cols, workgroups });
}

/** Pearson correlations. Constant columns have undefined correlations, encoded as zero. */
export async function correlation(gpu: GpuWorkspace, input: GpuMatrix) {
    const cov = await gpu.covariance(input);
    const cols = input.cols;
    return gpu.map({
        inputs: [cov],
        rows: cols,
        cols,
        body: `
        let a=x0[row*${cols + 1}u];
        let b=x0[col*${cols + 1}u];
        if(a<=0.0 || b<=0.0){return 0.0;}
        return clamp(x0[i]/sqrt(a)/sqrt(b),-1.0,1.0);`,
    });
}
