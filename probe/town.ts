// A made-up town with walls at every angle, at the size of a real one: how many answers change from one graphics card to
// another? Every number of it comes from the code below, so nothing is loaded, and what each card answers is returned.
import { TriangulatorBuildings } from '@urban-toolkit/autk-core';
import { ComputeGpgpu, ComputeRaycast, ComputeRender, GpuPipeline } from './calls';

const getSharedGpuDevice = () => new (class extends GpuPipeline { ask() { return this.getDevice(); } })().ask();

function town(count: number, seed: number, spread: number) {
    let state = seed;
    const random = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
    return { type: 'FeatureCollection', features: Array.from({ length: count }, () => {
        const x = (random() - 0.5) * spread, y = (random() - 0.5) * spread, w = 4 + random() * 20, d = 4 + random() * 20, turn = random() * Math.PI, height = 5 + random() * 80;
        const ring = [[-w, -d], [w, -d], [w, d], [-w, d], [-w, -d]].map(([a, b]) => [x + a * Math.cos(turn) - b * Math.sin(turn), y + a * Math.sin(turn) + b * Math.cos(turn)]);
        return { type: 'Feature', properties: { height }, geometry: { type: 'Polygon', coordinates: [ring] } };
    }) } as any;
}
async function zipped(bytes: Uint8Array): Promise<string> {
    const zip = new Uint8Array(await new Response(new Blob([bytes as any]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    let text = '';
    for (const byte of zip) text += String.fromCharCode(byte);
    return btoa(text);
}

export async function runWebGpuCases() {
    const device = await getSharedGpuDevice(), info = device.adapterInfo, began = performance.now();
    const [meshes, components] = TriangulatorBuildings.buildMesh(town(6000, 7, 2800), [0, 0]);
    const positions = Float32Array.from(meshes.flatMap(({ position, indices }) => Array.from(indices!).flatMap((i) => Array.from(position.subarray(i * 3, i * 3 + 3)))));
    const ownerIndices = Uint32Array.from(components.flatMap(({ nTriangles }, owner) => Array(nTriangles).fill(owner)));
    const xyz: number[] = [], normals: number[] = [];
    for (let y = 0; y < 500; y++) for (let x = 0; x < 500; x++) { xyz.push(4 * x - 998, 4 * y - 998, 0); normals.push(0, 0, 1); }
    const ground = xyz.length / 3;
    for (let t = 0; t < ownerIndices.length; t++) {
        const [a, b, c] = [0, 3, 6].map((v) => Array.from(positions.subarray(9 * t + v, 9 * t + v + 3))), u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
        xyz.push(...a.map((x, i) => (x + b[i] + c[i]) / 3));
        normals.push(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    }
    // From 6 to 72 degrees up, all around.
    const directions = Array.from({ length: 64 }, (_, i) => { const up = ((6 + (66 * i) / 63) * Math.PI) / 180, around = i * 2.4; return [Math.sin(around) * Math.cos(up), Math.cos(around) * Math.cos(up), Math.sin(up)] as [number, number, number]; });
    const n = xyz.length / 3, bits = new Uint8Array(Math.ceil((64 * n) / 8));
    const scene = await new ComputeRender().prepare({ mesh: { positions }, receivers: Float32Array.from(xyz), normals: Float32Array.from(normals) });
    let pictures = 0, totals: number[] = [];
    try {
        const { masks } = await scene.run({ sampling: { type: 'directions', directions }, resolution: 4096, biasMeters: 1, output: 'masks' });
        pictures = performance.now() - began;
        masks!.forEach((mask, d) => mask.forEach((shaded, i) => { if (shaded) bits[(d * n + i) >> 3] |= 1 << ((d * n + i) & 7); }));
        const { count, longestRun } = await new ComputeGpgpu().reduceRuns(masks!, directions.map((_, i) => i));
        totals = [count, longestRun].map((values) => values.reduce((sum, v) => sum + v, 0));
    } finally {
        await scene.dispose();
    }
    // Every 125th cell of the ground, 2,000 in all: everyone on the ray, and the nearest one.
    const some = Float32Array.from(Array.from({ length: 2000 }, (_, i) => xyz.slice(375 * i, 375 * i + 3)).flat()), met: Record<string, string> = {}, hits: Record<string, number> = {};
    const rays = await new ComputeRaycast().prepare({ mesh: { positions, ownerIndices } });
    try {
        for (const query of [{ type: 'all', maxHits: 32, distinctBy: 'feature' }, { type: 'closest' }] as const) {
            const got = await rays.run({ origins: some, sampling: { type: 'directions', directions }, query, minDistance: 1e-7 }), owners: number[] = [];
            got.counts.forEach((found, row) => { owners.push(found); for (let rank = 0; rank < found; rank++) owners.push(got.hit(row, rank)!.ownerIndex); });
            met[query.type] = await zipped(new Uint8Array(Uint16Array.from(owners).buffer));
            hits[query.type] = got.counts.reduce((sum, v) => sum + v, 0);
            if (got.truncated.some(Boolean)) hits.truncated = 1;
        }
    } finally {
        await rays.dispose();
    }
    return {
        adapter: { vendor: info.vendor, architecture: info.architecture }, buildings: 6000, triangles: ownerIndices.length, ground, points: n, directions: 64, totals, hits,
        seconds: +((performance.now() - began) / 1000).toFixed(1), picturesSeconds: +(pictures / 1000).toFixed(1), bits: await zipped(bits), met,
    };
}
