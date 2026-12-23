// Compare packed output against the public chunk API plus a renderer-side merge.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as current from '../../dist/autk-core.js';

const [, , baseline, polygons, roads] = process.argv;
const previous = baseline && baseline !== '-' ? await import(pathToFileURL(baseline)) : current;

function merge(chunks) {
    const position = new Float32Array(chunks.reduce((n, c) => n + c.position.length, 0));
    const indices = new Uint32Array(chunks.reduce((n, c) => n + c.indices.length, 0));
    let p = 0, i = 0;
    for (const chunk of chunks) {
        position.set(chunk.position, p);
        for (let j = 0; j < chunk.indices.length; j++) indices[i++] = p / 2 + chunk.indices[j];
        p += chunk.position.length;
    }
    return { position, indices };
}

function compare(role, file) {
    const polygon = role === 'polygons';
    const collection = file ? JSON.parse(readFileSync(file, 'utf8')) : {
        type: 'FeatureCollection',
        features: Array.from({ length: 10000 }, (_, id) => {
            const x = id % 100 * 10, y = Math.floor(id / 100) * 10;
            const ring = [[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8], [x, y]];
            const geometry = polygon ? { type: 'Polygon', coordinates: [ring] }
                : { type: 'LineString', coordinates: ring.slice(0, 3) };
            return { type: 'Feature', properties: {}, id, geometry };
        }),
    };
    const origin = [0, 0];
    function build(packed) {
        const core = packed ? current : previous;
        const combine = chunks => packed ? chunks[0] : merge(chunks);
        if (polygon) {
            const [fills, components] = core.TriangulatorPolygons.buildMesh(collection, origin, role, packed);
            const [edges, borders] = core.TriangulatorPolygons.buildBorder(collection, origin, packed);
            return { fill: combine(fills), border: combine(edges), components, borders };
        }
        const { geometry, ...data } = core.PolylineBuilder.build(collection, origin, role, role, packed);
        return { ...data, geometry: combine(geometry) };
    }
    assert.deepEqual(build(true), build(false));
    const samples = [[], []];
    for (let i = 0; i < 12; i++) {
        for (const mode of [i % 2, 1 - i % 2]) {
            global.gc?.();
            const start = performance.now();
            build(Boolean(mode));
            if (i >= 3) samples[mode].push(performance.now() - start);
        }
    }
    const [mergedMs, packedMs] = samples.map(row => row.sort((a, b) => a - b)[4]);
    console.log({ role, features: collection.features.length, mergedMs, packedMs });
}

compare('polygons', polygons);
compare('polylines', roads);
compare('roads', roads);
