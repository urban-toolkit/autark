import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { getFeatureIds, reserveAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import { MapEvent } from '@urban-toolkit/autk-map';
import { NiteroiApp } from '../../../../src/niteroi/app';
import { BAND_COUNT, ROADS_LAYER, START_YEAR } from '../../../../src/niteroi/config';

async function runWebGpuCases() {
    const host = document.body.appendChild(document.createElement('div'));
    const canvas = host.appendChild(document.createElement('canvas'));
    canvas.style.cssText = 'width:400px;height:400px';
    const scatterHost = host.appendChild(document.createElement('div'));
    const lineHost = host.appendChild(document.createElement('div'));
    const app = new NiteroiApp();
    const data = app['data'];
    const load = data.load.bind(data);
    data.load = progress => load(progress, '/usecases/public/');
    reserveAutkIds(1000000);
    const joined = new Map<AutkId, number[]>();
    const spatialQuery = data.db.spatialQuery.bind(data.db);
    data.db.spatialQuery = async params => {
        const result = await spatialQuery(params);
        const source = await data.db.getLayer(ROADS_LAYER);
        const index = getFeatureIds(source);
        source.features.forEach((feature, i) => {
            const bands = feature.properties!.sjoin.avg;
            joined.set(index[i], Array.from({ length: BAND_COUNT }, (_, j) => bands['lst.band_' + (j + 1)] ?? 0));
        });
        return result;
    };
    try {
        await app.init({ canvas, scatterHost, lineHost, onProgress: message => console.info(message) });
        const map = app['map']['map'];
        const roads = app['roads'];
        const index = map.getFeatureIds(ROADS_LAYER);
        if (roads.features.length !== joined.size || roads.features.some((_, i) => !joined.has(index[i]))) {
            throw new Error('The SQL projection or regression changed road identities.');
        }
        const position = roads.features.findIndex((feature, i) => i > 0 && feature.geometry.type === 'LineString'
            && feature.geometry.coordinates.length > 1 && Number.isFinite(feature.properties?.compute.angle)
            && Math.hypot(feature.geometry.coordinates[1][0] - feature.geometry.coordinates[0][0],
                feature.geometry.coordinates[1][1] - feature.geometry.coordinates[0][1]) > 50);
        const geometry = roads.features[position]?.geometry;
        if (geometry?.type !== 'LineString') throw new Error('Missing computed line.');
        const [a, b] = geometry.coordinates;
        const x = (a[0] + b[0]) / 2;
        const y = (a[1] + b[1]) / 2;
        map.updateRenderInfo(ROADS_LAYER, { polylinesWidth: 3 });
        map.fitBounds([x - 30, y - 30, x + 30, y + 30]);
        const picked = new Promise<AutkId[]>((resolve, reject) => {
            const timeout = setTimeout(() => reject(new Error('Road pick timed out')), 5000);
            map.events.on(MapEvent.CLICK, event => {
                if (event.kind !== 'feature') return;
                clearTimeout(timeout);
                resolve(event.selection);
            });
        });
        map.updateRenderInfo(ROADS_LAYER, { pickedComps: [200, 200] });
        map.draw();
        const ids = await picked;
        const expected = joined.get(ids[0]);
        if (ids.length !== 1 || !expected || ids[0] !== index[position]) {
            throw new Error(`Expected road ${index[position]}, picked [${ids}].`);
        }
        const points = lineHost.querySelectorAll('circle.autkMark');
        if (points.length !== BAND_COUNT) throw new Error('Missing time series points.');
        points.forEach((node, i) => {
            const row = (node as unknown as { __data__: { autkIds: number[]; bucket: string; value: number } }).__data__;
            if (row.autkIds[0] !== ids[0] || Number(row.bucket) !== START_YEAR + i || row.value !== expected[i]) {
                throw new Error('Unexpected road, year or temperature at point ' + i);
            }
        });
        return { status: 'passed', roads: joined.size, picked: ids[0], years: points.length };
    } finally {
        app['map']?.['map'].destroy();
        app['plots']?.['scatterplot'].destroy();
        app['plots']?.['linechart'].destroy();
        await data.db.destroy();
        host.remove();
    }
}

test('niteroi identity', gpuCase(runWebGpuCases), 600_000);
