import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import type { Feature, FeatureCollection } from 'geojson';
import { computeRoadSkyView, computeSkyImpact } from '../../../../../src/urbane/src/compute-sky';
import { AutkDb } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../../../../../src/shared/duckdb';
import { RoadSearch } from '../../../../../src/urbane/src/db';
import { segmentRoadNetwork } from '../../../../../src/urbane/src/data';

/** End-to-end road comparison using the same GPU path as Urbane startup. */
async function runWebGpuCases() {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU is required for the road sky-exposure regression.');
    const db = new AutkDb();
    await initializeUseCaseDb(db);
    try {
        return await compareRoads(db, adapter);
    } finally {
        await db.destroy();
    }
}

async function compareRoads(db: AutkDb, adapter: GPUAdapter) {
    const ox = -8230000, oy = 4940000;
    const site: Feature = { type: 'Feature', properties: { building_id: 'site', height: 40 }, geometry: {
        type: 'Polygon', coordinates: [[[20, -40], [40, -40], [40, 40], [20, 40], [20, -40]].map(([x, y]) => [ox + x, oy + y])],
    } };
    const buildings: FeatureCollection = { type: 'FeatureCollection', features: [site] };
    const roads: FeatureCollection = { type: 'FeatureCollection', features: [0, 60].map(x => ({
        type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[ox + x, oy - 5], [ox + x, oy + 5]] },
    })) };
    const baseline = await computeRoadSkyView(buildings, roads);
    const original = JSON.stringify(baseline);
    const nearby = await new RoadSearch(db, baseline).nearbyRoads(site);
    if (nearby.features.length !== 2) throw new Error('Expected one road on each side of the site.');
    const same = await computeSkyImpact(buildings, 'site', site, nearby);
    if (same.some(row => Math.abs(row.delta) > 1e-8)) throw new Error('An identical scene changed road exposure.');
    const tall: Feature = { ...site, properties: { ...site.properties, height: 100 } };
    const losses = await computeSkyImpact(buildings, 'site', tall, nearby);
    if (!losses.every(row => row.delta < 0)) throw new Error('Expected exposure losses on both sides of the taller building.');
    const short: Feature = { ...site, properties: { ...site.properties, height: 1 } };
    const gains = await computeSkyImpact(buildings, 'site', short, nearby);
    if (!gains.every(row => row.delta > 0)) throw new Error('Expected increased road exposure on both sides after lowering the building.');
    if (JSON.stringify(baseline) !== original) throw new Error('Scenario computation mutated the road baseline.');
    const network = segmentRoadNetwork({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: [[ox - 800, oy - 60], [ox + 800, oy - 60]] },
    }] });
    const networkBaseline = await computeRoadSkyView(buildings, network);
    const local = await computeSkyImpact(buildings, 'site', tall, await new RoadSearch(db, networkBaseline).nearbyRoads(site));
    if (network.features.length < 5 || new Set(local.map(row => row.delta)).size < 2) {
        throw new Error('A long road must produce separate segment-level exposure changes, not one way-wide color.');
    }
    const wideRoads: FeatureCollection = { type: 'FeatureCollection', features: [...network.features,
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[ox + 24000.123, oy + 18000.789], [ox + 24100.456, oy + 18030.012]] } },
    ] };
    const dense: FeatureCollection = { type: 'FeatureCollection', features: [site, ...Array.from({ length: 80 }, (_, i): Feature => {
        const cx = ox - 900 + i * 23.1749, cy = oy + (i % 2 ? -1 : 1) * (85.324 + i % 9 * 17.41);
        const ring = [[-9.37, -12.13], [11.17, -10.37], [13.73, 9.71], [-8.11, 13.37], [-9.37, -12.13]];
        return { type: 'Feature', properties: { building_id: `context-${i}`, height: 17.31 + i * 1.37 },
            geometry: { type: 'Polygon', coordinates: [ring.map(([x, y]) => [cx + x, cy + y])] } };
    })] };
    const wideBaseline = await computeRoadSkyView(dense, wideRoads);
    const unchangedSubset = await computeSkyImpact(dense, 'site', site, await new RoadSearch(db, wideBaseline).nearbyRoads(site));
    if (unchangedSubset.some(row => Math.abs(row.delta) > 1e-8)) {
        throw new Error(`An identical scene changed when using a subset of the startup roads: ${JSON.stringify(unchangedSubset)}`);
    }
    return { adapter: adapter.info, checks: ['identical scene unchanged', 'loss on both sides', 'gain on both sides', 'immutable baseline', 'local changes on a subdivided long road', 'identical full-baseline/local-subset scene unchanged'], losses, gains, segments: network.features.length, unchangedSubsetSamples: unchangedSubset.length };
}

test('urbane sky impact', gpuCase(runWebGpuCases));
