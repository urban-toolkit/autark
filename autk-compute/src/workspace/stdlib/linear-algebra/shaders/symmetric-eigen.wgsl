// Parallel Jacobi diagonalization. One workgroup owns a small attribute matrix.
// Disjoint pairs rotate together. An odd order gets one idle column per round.
const n = __WIDTH__u;
const last = n + n % 2u - 1u;
const pairs = (last + 1u) / 2u;
@group(0) @binding(0) var<storage,read_write> a:array<f32>;
@group(0) @binding(1) var<storage,read_write> v:array<f32>;
var<workgroup> rotations:array<vec2f,64>;
var<workgroup> changed:atomic<u32>;
var<workgroup> done:u32;

fn pair(round:u32, k:u32) -> vec2u {
    let i=select((round+k)%last,last,k==0u);
    let j=(round+last-k)%last;
    return vec2u(min(i,j),max(i,j));
}

fn rotation(i:u32,j:u32) -> vec2f {
    let x=a[i*n+i];
    let y=a[j*n+j];
    let b=a[i*n+j];
    if(abs(b)<=1e-7*max(abs(x),abs(y))){return vec2f(1.0,0.0);}
    atomicStore(&changed,1u);
    let tau=(y-x)/(2.0*b);
    let t=select(1.0,-1.0,tau<0.0)/(abs(tau)+sqrt(1.0+tau*tau));
    return vec2f(1.0,t)*inverseSqrt(1.0+t*t);
}

fn rotate(r:vec2f, x:f32, y:f32) -> vec2f {
    return vec2f(r.x*x-r.y*y,r.y*x+r.x*y);
}

@compute @workgroup_size(64)
fn main(@builtin(local_invocation_index) lane:u32) {
    for(var sweep=0u;sweep<20u;sweep++){
        if(lane==0u){atomicStore(&changed,0u);}
        workgroupBarrier();
        for(var round=0u;round<last;round++){
            if(lane<pairs){
                let ij=pair(round,lane);
                if(ij.y<n){rotations[lane]=rotation(ij.x,ij.y);}
            }
            workgroupBarrier();
            storageBarrier();
            // Right multiply A and the accumulated eigenvectors by J.
            for(var k=lane;k<pairs*n;k+=64u){
                let p=k/n;
                let ij=pair(round,p);
                if(ij.y>=n){continue;}
                let l=(k%n)*n+ij.x;
                let h=(k%n)*n+ij.y;
                let ax=rotate(rotations[p],a[l],a[h]);
                let vx=rotate(rotations[p],v[l],v[h]);
                a[l]=ax.x; a[h]=ax.y;
                v[l]=vx.x; v[h]=vx.y;
            }
            storageBarrier();
            // Left multiply A by transpose(J).
            for(var k=lane;k<pairs*n;k+=64u){
                let p=k/n;
                let ij=pair(round,p);
                if(ij.y>=n){continue;}
                let l=ij.x*n+k%n;
                let h=ij.y*n+k%n;
                let ax=rotate(rotations[p],a[l],a[h]);
                a[l]=ax.x; a[h]=ax.y;
            }
            storageBarrier();
            workgroupBarrier();
        }
        if(lane==0u){done=atomicLoad(&changed);}
        if(workgroupUniformLoad(&done)==0u){break;}
    }
}
