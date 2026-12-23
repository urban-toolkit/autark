import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { ComputeRender } from '@urban-toolkit/autk-compute';
import { packDirectionalScene } from '../../../../../src/shadows/src/compute-forward';
import { computeBoundingBox } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { initializeUseCaseDb } from '../../../../../src/shared/duckdb';
import type { FeatureCollection } from 'geojson';
import {
    CHICAGO_AREA,
    CHICAGO_PBF,
    MANHATTAN_AREA,
    MANHATTAN_PBF,
    MANHATTAN_CENTER,
    MANHATTAN_SHADOW_CRS,
} from '../../../../../src/shadows/src/data';
import { prepareShadowScene, sampleBuildingSurfaces } from '../../../../../src/shadows/src/geometry';
import { fillMissingBuildingHeights } from '../../../../../src/shadows/src/data';
import { filterPillars } from '../../../../../src/shadows/src/data';
import {
    computeAreaShadows,
    AREA_DEPTH_BIAS_METERS,
    AREA_DEPTH_RESOLUTION,
    AREA_GRID_SIZE,
} from '../../../../../src/shadows/src/compute-shadow';
import { buildPreviewGrid, gridSunDirection } from '../../../../../src/shadows/src/grid';
import { computeDepthShadows } from '../../../../fixtures/shadows/reference-depth';
import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { computeInstantShadows } from '../../../../../src/shadows/src/compute-raycast';

/** Local-PBF full-area GPU validation; reports disagreement without treating rasterization as exact. */
async function runWebGpuCases() {
    const params = new URL(import.meta.url).searchParams;
    const manhattan = params.has('manhattan');
    const timestamp = params.has('morning') ? '2024-06-21T11:30:00Z' : '2024-06-21T18:07:30Z';
    const center = manhattan ? MANHATTAN_CENTER : undefined;
    const crs = manhattan ? MANHATTAN_SHADOW_CRS : undefined;
    const db = new AutkDb();
    await initializeUseCaseDb(db);
    await db.loadOsm({
        pbfFileUrl: `/usecases/public/data/${manhattan ? MANHATTAN_PBF : CHICAGO_PBF}`,
        queryArea: manhattan ? MANHATTAN_AREA : CHICAGO_AREA,
        outputTableName: 'table_osm',
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
    });
    const buildings = await db.getLayer('table_osm_buildings');
    if (!isVectorFeatureCollection(buildings)) throw new Error('Expected building features.');
    const extents = (
        await Promise.all(
            db
                .getLayersMetadata()
                .filter((layer) => layer.name.startsWith('table_osm_'))
                .map(async (layer) => computeBoundingBox((await db.getLayer(layer.name)) as FeatureCollection)),
        )
    ).filter((extent) => extent !== null);
    if (!extents.length) throw new Error('Missing loaded area.');
    const bounds: [number, number, number, number] = [
        Math.min(...extents.map((box) => box.minLon)),
        Math.min(...extents.map((box) => box.minLat)),
        Math.max(...extents.map((box) => box.maxLon)),
        Math.max(...extents.map((box) => box.maxLat)),
    ];
    const filtered = filterPillars(buildings);
    const estimate = fillMissingBuildingHeights(filtered.collection);
    const scene = prepareShadowScene(estimate.collection, db.getWorkspaceConfiguration().crs, crs);
    const ground = buildPreviewGrid(scene.origin, bounds, AREA_GRID_SIZE, crs).receivers;
    const surfaces = sampleBuildingSurfaces(scene.triangles);
    const receivers = [...ground, ...surfaces.map((surface) => surface.point)];
    await db.destroy();
    const sun = gridSunDirection(timestamp, center, crs);
    const started = performance.now();
    const depth = await computeDepthShadows(receivers, sun, scene.triangles, {
        resolution: AREA_DEPTH_RESOLUTION,
        biasMeters: AREA_DEPTH_BIAS_METERS,
    });
    const elapsedMs = Math.round(performance.now() - started);
    const startCompute = performance.now();
    const prepared = await new ComputeRender().prepare(packDirectionalScene(receivers, scene.triangles));
    const setupMs = performance.now() - startCompute;
    const startQuery = performance.now();
    const settings = {
        sampling: { type: 'directions' as const, directions: [sun] },
        resolution: AREA_DEPTH_RESOLUTION,
        biasMeters: AREA_DEPTH_BIAS_METERS,
    };
    const migrated = await prepared.run(settings);
    const queryMs = performance.now() - startQuery;
    const startRepeat = performance.now();
    const repeat = await prepared.run(settings);
    const repeatMs = performance.now() - startRepeat;
    await prepared.dispose();
    if (
        migrated.blocked?.length !== receivers.length ||
        !migrated.blocked.every((value, i) => value === repeat.blocked![i])
    )
        throw new Error('Depth comparison is not repeatable.');
    const changed = depth.reduce((n, value, i) => n + Number(Number(value === 'shadow') !== migrated.blocked![i]), 0);
    if (changed > receivers.length * 0.001)
        throw new Error('Depth migration changed ' + changed + ' masks out of ' + receivers.length);
    // Monthly profiles only consume the smaller ground grid. Check the
    // effect of excluding surface samples from the projection fit.
    async function monthly(points: typeof receivers) {
        const prepared = await new ComputeRender().prepare(packDirectionalScene(points, scene.triangles));
        try {
            return (await prepared.run(settings)).blocked!;
        } finally {
            await prepared.dispose();
        }
    }
    const profile = buildPreviewGrid(scene.origin, bounds, 128, crs).receivers;
    const groundProfile = await monthly(profile);
    const fullProfile = await monthly([...profile, ...surfaces.map((s) => s.point)]);
    const profileChanges = groundProfile.reduce((n, v, i) => n + Number(v !== fullProfile[i]), 0);
    // Sample within equal-sized strata. A fixed stride of 2,048 in a 512-wide
    // grid would take every ground point from the same column.
    let seed = 42;
    function sample(population: number[]) {
        const n = Math.min(128, population.length);
        if (!n) throw new Error('Missing receiver class.');
        return Array.from({ length: n }, (_, i) => {
            seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
            return population[Math.floor(((i + seed / 2 ** 32) * population.length) / n)];
        });
    }
    const roofs: number[] = [],
        facades: number[] = [];
    surfaces.forEach((s, i) => (s.normal[2] > 0.5 ? roofs : facades).push(ground.length + i));
    const strata = {
        ground: sample(ground.map((_, i) => i)),
        roof: sample(roofs),
        facade: sample(facades),
    };
    const indexes = Object.values(strata).flat();
    // Match the depth bias. This tests occlusion for the supplied mesh, not the accuracy of its heights.
    const origins = indexes.map((index) => {
        const point = receivers[index];
        return [
            point[0] + sun[0] * AREA_DEPTH_BIAS_METERS,
            point[1] + sun[1] * AREA_DEPTH_BIAS_METERS,
            point[2] + sun[2] * AREA_DEPTH_BIAS_METERS,
        ] as const;
    });
    const rayStart = performance.now();
    const rays = await computeInstantShadows(origins, sun, scene.triangles);
    const rayMs = performance.now() - rayStart;
    const cpuStart = performance.now();
    const reference = origins.map((origin) => traceInstantShadow(origin, sun, scene.triangles));
    const cpuMs = performance.now() - cpuStart;
    function facesAway(index: number) {
        if (index < ground.length) return false;
        const [x, y, z] = surfaces[index - ground.length].normal;
        return x * sun[0] + y * sun[1] + z * sun[2] <= 0;
    }
    let row = 0;
    const accuracy = Object.fromEntries(
        Object.entries(strata).map(([name, ids]) => {
            let falseShadow = 0,
                missedShadow = 0,
                classifiedDisagreements = 0,
                rayDisagreements = 0;
            for (const index of ids) {
                const expected = reference[row].status === 'shadow';
                const actual = migrated.blocked![index] === 1;
                if (actual !== expected && !facesAway(index)) classifiedDisagreements++;
                if (actual && !expected) falseShadow++;
                if (!actual && expected) missedShadow++;
                if (rays[row].status !== reference[row].status) rayDisagreements++;
                row++;
            }
            return [name, { count: ids.length, falseShadow, missedShadow, classifiedDisagreements, rayDisagreements }];
        }),
    );
    // Reconstruct the single-instant report from raw depth and normals, independently of
    // the app's schedule, GPU normal test, mask unpacking and per-building accumulator.
    const totals = new Map<string, { area: number; shaded: number }>();
    surfaces.forEach(({ sourceId, area }, i) => {
        const record = totals.get(sourceId) ?? { area: 0, shaded: 0 };
        record.area += area;
        const index = ground.length + i;
        if (facesAway(index) || migrated.blocked![index]) record.shaded += area;
        totals.set(sourceId, record);
    });
    const buildingCount = totals.size;
    const report = await computeAreaShadows(scene.origin, scene.triangles, bounds, timestamp, 0, 1, {
        center,
        metricCrs: crs,
    });
    if (depth.length !== receivers.length || !buildingCount || report.validMinutes !== 1)
        throw new Error('Full-area result is incomplete.');
    const grid = report.raster.features[0].properties!;
    for (const band of [grid.gross, grid.continuous] as Float32Array[]) {
        if (band.length !== ground.length || band.some((value, i) => value !== migrated.blocked![i]))
            throw new Error('Ground report differs from the depth mask.');
    }
    let maxBuildingError = 0;
    for (const building of report.buildings) {
        const record = totals.get(building.sourceId);
        if (!record || Math.abs(record.area - building.area) > 1e-6)
            throw new Error('Invalid building identity or area');
        const fraction = record.shaded / record.area;
        maxBuildingError = Math.max(
            maxBuildingError,
            Math.abs(building.grossMinutes - fraction),
            Math.abs(building.continuousMinutes - fraction),
        );
        totals.delete(building.sourceId);
    }
    if (totals.size || !(maxBuildingError < 1e-5)) throw new Error('Invalid building report: ' + maxBuildingError);
    return {
        timestamp,
        elevation: (Math.asin(sun[2]) * 180) / Math.PI,
        maxBuildingError,
        groundSamples: ground.length,
        surfaceSamples: surfaces.length,
        buildings: buildingCount,
        sceneTriangles: scene.triangles.length,
        skippedBuildings: scene.skippedBuildings,
        estimatedBuildings: estimate.estimatedBuildings,
        estimatedParts: estimate.estimatedParts,
        filteredParts: filtered.filteredParts,
        averageHeightMeters: estimate.averageHeight,
        heightStandardDeviationMeters: estimate.standardDeviation,
        depthResolution: AREA_DEPTH_RESOLUTION,
        manhattan,
        elapsedMs,
        setupMs,
        queryMs,
        repeatMs,
        changed,
        rayMs,
        profileChanges,
        cpuMs,
        accuracy,
        note: 'Prepared depth masks and closest-hit rays vs CPU rays, with the same bias. Sample counts are not area weights.',
    };
}

// Allow for the cold spatial extension, city import and both GPU and CPU references.
test('shadow profiler area', gpuCase(runWebGpuCases), 180_000);
