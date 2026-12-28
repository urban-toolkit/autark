// The recorded run of Autark's Shadow Accrual Maps page, through the calls that this branch brings to release 5.0.0.
// Numbers are returned and nothing is thrown, so that one run says how close a graphics card comes, and where it does not.
import { computeOrigin, TriangulatorBuildings } from '@urban-toolkit/autk-core';
import { ComputeGpgpu, ComputeRaycast, ComputeRender, GpuPipeline, GpuWorkspace } from './calls';
import input from './input.json';
import output from './output.json';
import south from './output-south.json';
import suns from './months-sun.json';

const getSharedGpuDevice = () => new (class extends GpuPipeline { ask() { return this.getDevice(); } })().ask();

type Vec = [number, number, number];
type Points = { xyz: Float32Array; normals: Float32Array };

function meshOf(city: any, origin: [number, number]) {
    const [meshes, components] = TriangulatorBuildings.buildMesh(city, origin);
    const count = meshes.reduce((n, m) => n + m.indices!.length / 3, 0);
    const positions = new Float32Array(count * 9), ownerIndices = new Uint32Array(count);
    let t = 0, first = 0;
    for (const { position, indices } of meshes)
        for (let i = 0; i < indices!.length; i += 3, t++)
            for (let v = 0; v < 3; v++) for (let a = 0; a < 3; a++) positions[t * 9 + v * 3 + a] = position[indices![i + v] * 3 + a];
    components.forEach(({ nTriangles }, owner) => { ownerIndices.fill(owner, first, first + nTriangles); first += nTriangles; });
    return { positions, ownerIndices, ids: city.features.map((f: any) => f.properties.building_id) as string[] };
}

/** The middle of each square cell over a box, row by row from the south, as the page has them. */
function cellsOver([w, s, e, n]: number[], size: number, origin: [number, number]): Points {
    const xyz: number[] = [], normals: number[] = [];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        xyz.push(w + ((x + 0.5) * (e - w)) / size - origin[0], s + ((y + 0.5) * (n - s)) / size - origin[1], 0);
        normals.push(0, 0, 1);
    }
    return { xyz: Float32Array.from(xyz), normals: Float32Array.from(normals) };
}

/** The middle of each triangle of a wall or a roof, with the building it is of and its area, as the page has them. */
function surfacesOf({ positions, ownerIndices }: ReturnType<typeof meshOf>) {
    const xyz: number[] = [], normals: number[] = [], owner: number[] = [], area: number[] = [];
    ownerIndices.forEach((o, t) => {
        const [a, b, c] = [0, 3, 6].map((v) => Array.from(positions.subarray(t * 9 + v, t * 9 + v + 3)));
        const u = b.map((x, i) => x - a[i]), v = c.map((x, i) => x - a[i]);
        const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], length = Math.hypot(...normal);
        if (length < 1e-10 || normal[2] < -1e-10) return;
        xyz.push(...a.map((x, i) => (x + b[i] + c[i]) / 3));
        normals.push(...normal.map((x) => x / length));
        owner.push(o);
        area.push(length / 2);
    });
    return { xyz, normals, owner, area };
}

function within(rings: number[][][], x: number, y: number): boolean {
    let odd = false;
    for (const ring of rings) for (let i = 0; i + 1 < ring.length; i++) {
        const [ax, ay] = ring[i], [bx, by] = ring[i + 1];
        if (ay <= y !== by <= y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) odd = !odd;
    }
    return odd;
}
/** The cells that no building stands on. One held up over the ground leaves it open. */
function openCells(city: any, { xyz }: Points, origin: [number, number]): number[] {
    const standing: number[][][][] = city.features.flatMap((f: any) => f.geometry.geometries.flatMap((g: any, i: number) =>
        (f.properties.parts[i].min_height > 0 ? [] : g.type === 'Polygon' ? [g.coordinates] : g.coordinates)));
    return Array.from({ length: xyz.length / 3 }, (_, i) => i)
        .filter((i) => !standing.some((rings) => within(rings, xyz[3 * i] + origin[0], xyz[3 * i + 1] + origin[1])));
}

/** One bit an answer, direction by direction, zipped: what a difference is read from afterwards. */
async function zipped(masks: readonly Uint8Array[]): Promise<string> {
    const n = masks[0].length, bits = new Uint8Array(Math.ceil((masks.length * n) / 8));
    masks.forEach((mask, d) => mask.forEach((shaded, i) => { if (shaded) bits[(d * n + i) >> 3] |= 1 << ((d * n + i) & 7); }));
    const bytes = new Uint8Array(await new Response(new Blob([bits]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
}

async function measure(mesh: Float32Array, { xyz, normals }: Points, directions: Vec[], sequence: number[][], step: number, maxSlicesPerBatch = 32) {
    const began = performance.now(), order = sequence.flatMap((day) => [...day, -1]), n = xyz.length / 3;
    const options = { sampling: { type: 'directions', directions }, resolution: 4096, biasMeters: 1, output: 'masks', maxSlicesPerBatch } as const;
    const scene = await new ComputeRender().prepare({ mesh: { positions: mesh }, receivers: xyz, normals });
    try {
        const { masks, batchCount } = await scene.run(options);
        const { count, longestRun } = await new ComputeGpgpu().reduceRuns(masks!, order);
        // The same without leaving the card, each step with minutes of its own, as the grammar's pass is to have it.
        const words = Math.ceil(directions.length / 32);
        const stayed = await GpuWorkspace.run(async (gpu) => {
            const answers = await scene.runGpu(gpu, options), out = await gpu.zeros(n, 2, 'u32');
            await gpu.scatter({
                inputs: [answers, await gpu.upload(Uint32Array.from(order)), await gpu.upload(Float32Array.from(order, (d) => (d < 0 ? 0 : step)))], outputs: [out], rows: n,
                body: `var total=0.0;var longest=0.0;var run=0.0;
                    for(var i=0u;i<${order.length}u;i++){
                        let j=x1[i];
                        if(j<${directions.length}u && (x0[row*${4 + words}u+4u+j/32u] & (1u<<(j%32u)))!=0u){total+=x2[i];run+=x2[i];longest=max(longest,run);}else{run=0.0;}
                    }
                    atomicStore(&out0[row*2u],bitcast<u32>(total));
                    atomicStore(&out0[row*2u+1u],bitcast<u32>(longest));`,
            });
            return new Float32Array(((await gpu.read(out)) as Uint32Array).buffer);
        });
        let apart = 0;
        for (let i = 0; i < n; i++) if (stayed[2 * i] !== count[i] * step || stayed[2 * i + 1] !== longestRun[i] * step) apart++;
        return {
            gross: Array.from(count, (c) => (c * step) / sequence.length), unbroken: Array.from(longestRun, (c) => c * step),
            masks: masks!, batchCount, keptOnTheCardApart: apart, ms: Math.round(performance.now() - began),
        };
    } finally {
        await scene.dispose();
    }
}

function compare(mine: ArrayLike<number>, theirs: ArrayLike<number>, at: readonly number[], step: number) {
    let sum = 0, was = 0, same = 0, near = 0, most = 0;
    const cells: string[] = [];
    for (const i of at) {
        const off = Math.abs(mine[i] - theirs[i]);
        sum += mine[i]; was += theirs[i]; most = Math.max(most, off);
        if (off < 1e-3) same++; else cells.push(`${i}:${+mine[i].toFixed(2)}/${+theirs[i].toFixed(2)}`);
        if (off < step + 1e-3) near++;
    }
    const share = (n: number) => +((100 * n) / at.length).toFixed(3);
    return { mean: +(sum / at.length).toFixed(4), recorded: +(was / at.length).toFixed(4), same: share(same), withinOneStep: share(near), most: +most.toFixed(3), cellsApart: cells.length, cells: cells.slice(0, 500).join(' ') };
}

type Recorded = { gross: number[]; continuous: number[]; buildings: { sourceId: string; grossMinutes: number; continuousMinutes: number }[] };
/** Ground and buildings together, in one table of points, as the page puts them. */
async function period(city: any, bounds: number[], origin: [number, number], own: { xyz: number[]; normals: number[]; owner: number[]; area: number[] },
    directions: Vec[], sequence: number[][], recorded: Recorded, maxSlicesPerBatch?: number) {
    const { positions, ids } = meshOf(city, origin), cells = cellsOver(bounds, 120, origin), n = cells.xyz.length / 3;
    const both = { xyz: Float32Array.from([...cells.xyz, ...own.xyz]), normals: Float32Array.from([...cells.normals, ...own.normals]) };
    const got = await measure(positions, both, directions, sequence, 15, maxSlicesPerBatch), open = openCells(city, cells, origin);
    const mean = (values: number[], id: string) => {
        let sum = 0, all = 0;
        own.owner.forEach((o, i) => { if (ids[o] === id) { sum += values[n + i] * own.area[i]; all += own.area[i]; } });
        return sum / all;
    };
    return {
        result: {
            directions: directions.length, triangles: positions.length / 9, open: open.length, surfaces: own.owner.length, batches: got.batchCount, ms: got.ms, keptOnTheCardApart: got.keptOnTheCardApart,
            gross: compare(got.gross, recorded.gross, open, 15), unbroken: compare(got.unbroken, recorded.continuous, open, 15),
            everyCell: compare(got.gross, recorded.gross, Array.from({ length: n }, (_, i) => i), 15).cellsApart,
            buildings: recorded.buildings.map((b) => ({ id: b.sourceId, gross: +mean(got.gross, b.sourceId).toFixed(4), was: +b.grossMinutes.toFixed(4), unbroken: +mean(got.unbroken, b.sourceId).toFixed(4), wasUnbroken: +b.continuousMinutes.toFixed(4) })),
        },
        masks: got.masks,
    };
}

async function casters(name: string) {
    const origin = input.bounds.slice(0, 2) as [number, number], [which, rule] = name.split('-') as ['solstice' | 'winter', string];
    const { positions, ownerIndices, ids } = meshOf(input.city, origin), { xyz } = cellsOver(input.bounds, 120, origin);
    const { directions, sequence } = output.casterSun[which] as { directions: Vec[]; sequence: number[][] }, was = (output.casters as any)[name];
    const inside = Array.from({ length: xyz.length / 3 }, (_, i) => i).filter((i) => within(input.area.coordinates, xyz[3 * i] + origin[0], xyz[3 * i + 1] + origin[1]));
    const origins = Float32Array.from(inside.flatMap((i) => [...xyz.subarray(3 * i, 3 * i + 3)])), minutes = directions.map(() => 0), by = ids.map(() => 0);
    for (const day of sequence) for (const d of day) if (d >= 0) minutes[d] += 30;
    let union = 0;
    const scene = await new ComputeRaycast().prepare({ mesh: { positions, ownerIndices } });
    try {
        for (let start = 0; start < directions.length; start += 32) {
            const some = directions.slice(start, start + 32);
            const got = await scene.run({
                origins, sampling: { type: 'directions', directions: some }, minDistance: 1e-7,
                query: rule === 'nearest' ? { type: 'closest' } : { type: 'all', maxHits: 8, distinctBy: 'feature' },
            });
            if (got.truncated.some(Boolean)) throw new Error('More than 8 buildings on one ray.');
            got.counts.forEach((hits, row) => {
                if (hits) union += minutes[start + (row % some.length)];
                for (let k = 0; k < hits; k++) by[got.hit(row, k)!.ownerIndex] += minutes[start + (row % some.length)];
            });
        }
    } finally {
        await scene.dispose();
    }
    const area = 4 / (sequence.length * sequence[0].length * 30);
    return {
        cells: inside.length, wasCells: was.receiverCount, union: +(union * area).toFixed(4), wasUnion: was.unionShadowedAreaM2,
        buildings: ids.map((id, i) => ({ id, squareMeters: +(by[i] * area).toFixed(4), was: was.contributions.find((c: any) => c.sourceId === id)?.weightedAreaM2 ?? 0 })).filter((b) => b.squareMeters || b.was),
    };
}

export async function runWebGpuCases() {
    const device = await getSharedGpuDevice(), info = device.adapterInfo, uncaptured: string[] = [];
    device.addEventListener('uncapturederror', (event) => uncaptured.push(event.error.message));
    const { maxBufferSize, maxStorageBufferBindingSize, maxTextureDimension2D, maxStorageBuffersPerShaderStage } = device.limits;
    const corner = input.bounds.slice(0, 2) as [number, number], began = performance.now();
    const ids = input.city.features.map((f) => f.properties.building_id);
    const own = {
        xyz: output.samples.flatMap((s) => s.point), normals: output.samples.flatMap((s) => s.normal),
        owner: output.samples.map((s) => ids.indexOf(s.building)), area: output.samples.map((s) => s.area),
    };
    const { solstice, winter } = output.periods as any, runs: Record<string, any> = {}, masks: Record<string, string> = {}, notes: Record<string, unknown> = {};
    const keep = async (name: string, got: Awaited<ReturnType<typeof period>>) => { runs[name] = got.result; masks[name] = await zipped(got.masks); return got.masks; };
    const june = await keep('solstice', await period(input.city, input.bounds, corner, own, solstice.sun.directions, solstice.sun.sequence, solstice));
    await keep('winter', await period(input.city, input.bounds, corner, own, winter.sun.directions, winter.sun.sequence, winter));
    await keep('sydney', await period(south.city, south.bounds, south.bounds.slice(0, 2) as [number, number], own, south.sun[0] as Vec[], [south.sun[0].map((_, i) => i)], south));
    const built = surfacesOf(meshOf(input.proposal, corner));
    await keep('proposal', await period(input.proposal, input.bounds, corner, built, solstice.sun.directions, solstice.sun.sequence, output.proposal.solstice));

    // The page's own points must be what its rule makes of the same triangles, or the mesh is another one.
    const mine = surfacesOf(meshOf(input.city, corner));
    notes.pointsFarthestFromThePages = Math.max(...mine.xyz.map((x, i) => Math.abs(x - own.xyz[i])));
    // Two pictures at a time, as on a small card, one at a time, and the same again.
    for (const slices of [1, 2, 32]) {
        const again = (await period(input.city, input.bounds, corner, own, solstice.sun.directions, solstice.sun.sequence, solstice, slices)).masks;
        notes[`answersThatChangeWith${slices}AtATime`] = again.reduce((sum, mask, d) => sum + mask.reduce((s, v, i) => s + Number(v !== june[d][i]), 0), 0);
    }
    // The page counts from the middle of its city, and this harness from a corner of the box.
    const page = computeOrigin(input.city as any), move = [corner[0] - page[0], corner[1] - page[1], 0];
    for (const [name, recorded] of Object.entries({ solstice, winter })) {
        const moved = { ...own, xyz: own.xyz.map((x, i) => x + move[i % 3]) };
        runs[`${name}, from the page's origin`] = (await period(input.city, input.bounds, page, moved, recorded.sun.directions, recorded.sun.sequence, recorded)).result;
    }
    // The 21st of each month, the ground alone on cells of 4 m.
    const ground = cellsOver(input.bounds, 60, corner), open = openCells(input.city, ground, corner), { positions } = meshOf(input.city, corner), months = [];
    for (const [m, { directions, sequence }] of (suns as { directions: Vec[]; sequence: number[][] }[]).entries()) {
        const got = await measure(positions, ground, directions, sequence, 30), { mean, recorded, same, withinOneStep, most, cellsApart } = compare(got.gross, output.months[m], open, 30);
        months.push([m + 1, mean, recorded, same, withinOneStep, most, cellsApart].join(' '));
    }
    const who: Record<string, unknown> = {};
    for (const name of Object.keys(output.casters)) who[name] = await casters(name);
    await device.queue.onSubmittedWorkDone();
    return {
        adapter: { vendor: info.vendor, architecture: info.architecture, device: info.device, description: info.description },
        limits: { maxBufferSize, maxStorageBufferBindingSize, maxTextureDimension2D, maxStorageBuffersPerShaderStage },
        seconds: +((performance.now() - began) / 1000).toFixed(1), uncaptured, notes, runs, months, casters: who, masks,
    };
}
