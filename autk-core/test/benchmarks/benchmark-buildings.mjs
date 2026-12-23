// Run after building Core. Optionally pass a projected GeoJSON file and a previous Core bundle.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { strict as assert } from 'node:assert';
import { TriangulatorBuildings as current } from '../../dist/autk-core.js';

const [, , input, baseline] = process.argv;
const previous = baseline ? (await import(pathToFileURL(baseline))).TriangulatorBuildings : current;
const collection = input && input !== '-' ? JSON.parse(readFileSync(input, 'utf8')) : {
    type: 'FeatureCollection',
    features: Array.from({ length: 160000 }, (_, id) => {
        const x = id % 400 * 20, y = Math.floor(id / 400) * 20;
        return { type: 'Feature', id, properties: { height: 5 + id % 50 },
            geometry: { type: 'Polygon', coordinates: [[[x, y], [x + 10, y], [x + 10, y + 12], [x, y + 12], [x, y]]] } };
    }),
};
const origin = [0, 0];
function merged() {
    const [chunks, components] = previous.buildMesh(collection, origin);
    const position = new Float32Array(chunks.reduce((sum, c) => sum + c.position.length, 0));
    const indices = new Uint32Array(chunks.reduce((sum, c) => sum + c.indices.length, 0));
    let p = 0, i = 0;
    for (const chunk of chunks) {
        position.set(chunk.position, p);
        for (let j = 0; j < chunk.indices.length; j++) indices[i++] = chunk.indices[j] + p / 3;
        p += chunk.position.length;
    }
    return { geometry: { position, indices }, components };
}
const packed = () => current.buildPackedMesh(collection, origin);
function compare() {
    const old = merged(), next = packed();
    assert.deepEqual(next.components, old.components);
    for (const field of ['position', 'indices']) {
        const bytes = view => Buffer.from(view.buffer, view.byteOffset, view.byteLength);
        assert(bytes(old.geometry[field]).equals(bytes(next.geometry[field])), field);
    }
    console.log({ features: collection.features.length, triangles: next.geometry.indices.length / 3 });
}
compare();
const samples = [[], []];
for (let iteration = 0; iteration < 23; iteration++) {
    for (const i of [iteration % 2, 1 - iteration % 2]) {
        globalThis.gc?.();
        const start = performance.now();
        [merged, packed][i]();
        if (iteration >= 3) samples[i].push(performance.now() - start);
    }
}
for (const [i, times] of samples.entries()) {
    times.sort((a, b) => a - b);
    console.log({ mode: ['chunks + merge', 'packed'][i], medianMs: (times[9] + times[10]) / 2, p95Ms: times[18] });
}
