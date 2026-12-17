/** Append indexed XY geometry, retaining only the active range for upload. */
export class PlanarMeshWriter {
    position: Float32Array;
    indices: Uint32Array;
    coordinateCount = 0;
    indexCount = 0;

    constructor(coordinates: number, indices: number) {
        this.position = new Float32Array(coordinates);
        this.indices = new Uint32Array(indices);
    }

    reserve(coordinates: number, indices: number): void {
        const p = this.coordinateCount + coordinates;
        const i = this.indexCount + indices;
        if (p > this.position.length) {
            const next = new Float32Array(Math.max(p, this.position.length * 2));
            next.set(this.position);
            this.position = next;
        }
        if (i > this.indices.length) {
            const next = new Uint32Array(Math.max(i, this.indices.length * 2));
            next.set(this.indices);
            this.indices = next;
        }
    }

    append({ flatCoords, flatIds }: { flatCoords: number[], flatIds: number[] }): void {
        this.reserve(flatCoords.length, flatIds.length);
        const base = this.coordinateCount / 2;
        this.position.set(flatCoords, this.coordinateCount);
        this.coordinateCount += flatCoords.length;
        for (const id of flatIds) this.indices[this.indexCount++] = base + id;
    }

    node(x: number, y: number): void {
        for (let vertex = 0; vertex < 5; vertex++) {
            this.position[this.coordinateCount++] = x;
            this.position[this.coordinateCount++] = y;
        }
    }

    triangle(a: number, b: number, c: number): void {
        this.indices[this.indexCount++] = a;
        this.indices[this.indexCount++] = b;
        this.indices[this.indexCount++] = c;
    }

    finish() {
        return {
            position: this.position.subarray(0, this.coordinateCount),
            indices: this.indices.subarray(0, this.indexCount),
        };
    }
}
