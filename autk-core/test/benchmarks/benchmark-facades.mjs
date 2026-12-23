// Compare packed construction with a previous Core build. Geometry counts can change.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as current from '../../dist/autk-core.js';

const [, , baseline, input] = process.argv;
if (!baseline) throw new Error('Pass a previous Core bundle and optionally a projected GeoJSON file.');
const versions = [await import(pathToFileURL(baseline)), current];

function square(x) {
    return { type: 'Polygon', coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] };
}

function synthetic(count, multipart) {
    return { type: 'FeatureCollection', features: Array.from({ length: count }, (_, id) => ({
        type: 'Feature', id, properties: { height: 10 },
        geometry: multipart ? { type: 'GeometryCollection', geometries: [square(id), square(id + 1)] } : square(id),
    })) };
}

function measure(collection, sampleWindows) {
    const samples = [[], []];
    const counts = [];
    for (let round = 0; round < 12; round++) {
        for (const i of [round % 2, 1 - round % 2]) {
            globalThis.gc?.();
            const start = performance.now();
            const mesh = versions[i].TriangulatorBuildings.buildPackedMesh(collection, [0, 0]);
            if (round >= 3) samples[i].push(performance.now() - start);
            if (round === 0) {
                const windows = sampleWindows
                    ? versions[i].TriangulatorBuildingWithWindows.buildWindowLayout(collection, 3).windows.length
                    : undefined;
                counts[i] = { triangles: mesh.geometry.indices.length / 3, windows };
            }
        }
    }
    for (const [i, times] of samples.entries()) {
        times.sort((a, b) => a - b);
        console.log({ features: collection.features.length, version: i ? 'current' : 'baseline',
            ...counts[i], medianMeshMs: times[4] });
    }
}

if (input) measure(JSON.parse(readFileSync(input, 'utf8')), true);
else {
    measure(synthetic(10000, true), true);
    measure(synthetic(160000, false), false);
}
