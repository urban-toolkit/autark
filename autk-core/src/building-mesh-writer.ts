import type { Footprint } from './building-facades';
import earcut from 'earcut';
import type { LayerGeometry } from './types-mesh';

/** Append local XYZ triangles in feature order, rebasing indices as each chunk ends. */
export class BuildingMeshWriter {
    private xyz: Float32Array;
    private ids: Uint32Array;
    private p = 0;
    private i = 0;
    private readonly xy: number[] = [];
    private readonly holes: number[] = [];
    private readonly floor: number[] = [];
    private readonly legacy?: LayerGeometry[];
    private emittedPoints = 0;
    private emittedTriangles = 0;

    constructor(features: number, legacy?: LayerGeometry[]) {
        this.legacy = legacy;
        // A rectangular footprint has 16 wall vertices, 4 roof vertices and 10 triangles.
        const capacity = legacy ? 1 : features;
        this.xyz = new Float32Array(capacity * 60);
        this.ids = new Uint32Array(capacity * 30);
    }

    get points() { return this.emittedPoints + this.p / 3; }
    get triangles() { return this.emittedTriangles + this.i / 3; }

    private reserve(coords: number, indices: number) {
        if (this.p + coords > this.xyz.length) {
            const next = new Float32Array(Math.max(this.p + coords, Math.ceil(this.xyz.length * 1.5)));
            next.set(this.xyz);
            this.xyz = next;
        }
        if (this.i + indices > this.ids.length) {
            const next = new Uint32Array(Math.max(this.i + indices, Math.ceil(this.ids.length * 1.5)));
            next.set(this.ids);
            this.ids = next;
        }
    }

    private finish(featureIndex: number) {
        if (!this.legacy) return;
        this.legacy.push({ position: this.xyz.slice(0, this.p), indices: this.ids.slice(0, this.i), featureIndex });
        this.emittedPoints += this.p / 3;
        this.emittedTriangles += this.i / 3;
        this.p = this.i = 0;
    }

    append(featureIndex: number, coords: number[], indices: number[]) {
        const start = this.p;
        this.reserve(coords.length, indices.length);
        this.xyz.set(coords, start);
        this.p += coords.length;
        for (const index of indices) this.ids[this.i++] = start / 3 + index;
        this.finish(featureIndex);
    }

    /** Reuse double-precision XY scratch space for flat roofs and optional floors. */
    writePart(featureIndex: number, part: Footprint, origin: number[], flat: boolean) {
        const { rings, base, height: top, exposed } = part;
        const { xy, holes, floor } = this;
        xy.length = holes.length = floor.length = 0;
        for (let r = 0; r < rings.length; r++) {
            const ring = rings[r];
            const begin = xy.length / 2;
            if (r) holes.push(begin);
            let count = ring.length;
            if (count > 1 && ring[0][0] === ring[count - 1][0] && ring[0][1] === ring[count - 1][1]) count--;
            if (!count) continue;
            const clipped = exposed?.[r];
            let quads = count;
            if (clipped) {
                for (const spans of clipped) if (spans) quads += spans.length - 1;
            }
            this.reserve(quads * 12, quads * 6);
            let area = 0;
            // Use the same local coordinates and summation order as computeRingArea.
            for (let j = 0; j < count; j++) {
                const a = ring[j], b = ring[(j + 1) % count];
                area += (a[0] - origin[0]) * (b[1] - origin[1]) - (b[0] - origin[0]) * (a[1] - origin[1]);
            }
            // Roof holes retain source order. Floors have CW exteriors and CCW holes.
            const reverseRoof = !r && area < 0;
            const reverseFloor = r ? area < 0 : area > 0;
            for (let j = 0; j < count; j++) {
                const roofPoint = ring[reverseRoof ? count - 1 - j : j];
                xy.push(roofPoint[0] - origin[0], roofPoint[1] - origin[1]);
                if (flat && base > 0) {
                    const floorPoint = ring[reverseFloor ? count - 1 - j : j];
                    floor.push(floorPoint[0] - origin[0], floorPoint[1] - origin[1]);
                }
            }
            const reverse = r > 0 && area > 0;
            for (let j = 0; j < count; j++) {
                const a = 2 * (begin + (reverse ? count - j - 1 : j));
                const b = 2 * (begin + (reverse ? count - 1 - (j + 1) % count : (j + 1) % count));
                // Reversing an open ring maps edge j to the original edge ending at n-1-j.
                const edge = reverseRoof || reverse ? (count - 2 - j + count) % count : j;
                const spans = clipped?.[edge];
                if (!spans) {
                    this.wall(xy[a], xy[a + 1], xy[b], xy[b + 1], base, top);
                } else {
                    for (const span of spans) this.wall(xy[a], xy[a + 1], xy[b], xy[b + 1], span.bottom, span.top);
                }
            }
        }
        if (this.i) this.finish(featureIndex);
        if (!flat) return;
        if (base > 0) this.cap(featureIndex, floor, base);
        this.cap(featureIndex, xy, top);
    }

    private wall(x0: number, y0: number, x1: number, y1: number, base: number, top: number) {
        const v = this.p / 3;
        this.vertex(x0, y0, base);
        this.vertex(x1, y1, base);
        this.vertex(x1, y1, top);
        this.vertex(x0, y0, top);
        this.ids[this.i++] = v;
        this.ids[this.i++] = v + 1;
        this.ids[this.i++] = v + 2;
        this.ids[this.i++] = v;
        this.ids[this.i++] = v + 2;
        this.ids[this.i++] = v + 3;
    }

    private cap(featureIndex: number, xy: number[], height: number) {
        const start = this.p / 3;
        const triangles = earcut(xy, this.holes.length ? this.holes : undefined);
        this.reserve(xy.length / 2 * 3, triangles.length);
        for (let j = 0; j < xy.length; j += 2) this.vertex(xy[j], xy[j + 1], height);
        for (const index of triangles) this.ids[this.i++] = start + index;
        this.finish(featureIndex);
    }

    private vertex(x: number, y: number, z: number) {
        this.xyz[this.p++] = x;
        this.xyz[this.p++] = y;
        this.xyz[this.p++] = z;
    }

    geometry() {
        return { position: this.xyz.subarray(0, this.p), indices: this.ids.subarray(0, this.i) };
    }
}
