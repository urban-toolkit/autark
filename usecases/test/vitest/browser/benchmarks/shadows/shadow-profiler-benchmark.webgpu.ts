import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { CHICAGO_AREA, CHICAGO_PBF } from '../../../../../src/shadows/src/data';
import { prepareShadowScene } from '../../../../../src/shadows/src/geometry';
import { fillMissingBuildingHeights } from '../../../../../src/shadows/src/data';
import { filterPillars } from '../../../../../src/shadows/src/data';
import { buildPreviewGrid, gridSunDirection } from '../../../../../src/shadows/src/grid';
import { selectShadowCasters } from '../../../../../src/shadows/src/compute-raycast';
import { computeInstantShadows } from '../../../../fixtures/shadows/reference-instant';
import { computeDepthShadows } from '../../../../fixtures/shadows/reference-depth';

/** Manual benchmark: loads the local PBF; wall-clock timings include uploads and readbacks. */
async function runWebGpuCases() {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw new Error('No WebGPU adapter.');
    const db = new AutkDb();
    await db.init();
    await db.loadOsm({ pbfFileUrl: `/usecases/public/data/${CHICAGO_PBF}`, queryArea: CHICAGO_AREA,
        outputTableName: 'table_osm', autoLoadLayers: { layers: ['buildings'] } });
    const buildings = await db.getLayer('table_osm_buildings');
    if (!isVectorFeatureCollection(buildings)) throw new Error('Expected building features.');
    const filtered = filterPillars(buildings);
    const estimate = fillMissingBuildingHeights(filtered.collection);
    const scene = prepareShadowScene(estimate.collection, db.getWorkspaceConfiguration().crs);
    const receivers = buildPreviewGrid(scene.origin).receivers;
    const directions = ['2024-06-21T18:07:30Z', '2024-06-21T18:22:30Z', '2024-06-21T18:37:30Z', '2024-06-21T18:52:30Z']
        .map((timestamp) => gridSunDirection(timestamp));
    const selectionStart = performance.now();
    const casters = selectShadowCasters(scene.triangles, receivers, directions);
    const selectionMs = performance.now() - selectionStart;
    const referenceTimes: number[] = []; const depthTimes: number[] = []; const disagreements: number[] = [];
    for (const sun of directions) {
        const startReference = performance.now();
        const reference = await computeInstantShadows(receivers, sun, casters);
        referenceTimes.push(Math.round(performance.now() - startReference));
        const startDepth = performance.now();
        const depth = await computeDepthShadows(receivers, sun, casters, { resolution: 1024 });
        depthTimes.push(Math.round(performance.now() - startDepth));
        disagreements.push(depth.filter((status, index) => status !== reference[index].status).length);
    }
    return { browser: navigator.userAgent, adapter: { vendor: adapter.info.vendor, architecture: adapter.info.architecture,
        device: adapter.info.device, description: adapter.info.description },
    sceneTriangles: scene.triangles.length, casterTriangles: casters.length,
    skippedBuildings: scene.skippedBuildings, filteredParts: filtered.filteredParts, estimatedBuildings: estimate.estimatedBuildings, averageHeightMeters: estimate.averageHeight,
    heightStandardDeviationMeters: estimate.standardDeviation,
    receiverCount: receivers.length, samples: directions.length,
    casterSelectionMs: Math.round(selectionMs), referenceSampleMs: referenceTimes, depthSampleMs: depthTimes, depthResolution: 1024,
    disagreementCountPerSample: disagreements, depthTextureBytes: 1024 * 1024 * 4,
    depthExplicitBufferBytes: casters.length * 9 * 4 + receivers.length * (16 + 4 + 4) + 16,
    readbackBytesPerSample: receivers.length * 4,
    note: 'Wall-clock timings include setup, uploads and readbacks; first sample is cold. Bytes exclude driver allocations and reference pipeline buffers.' };
}

test('shadow profiler benchmark', gpuCase(runWebGpuCases), 600_000);
