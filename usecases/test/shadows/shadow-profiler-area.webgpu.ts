import { ComputeRender } from '@urban-toolkit/autk-compute';
import { packDirectionalScene } from '../../src/shadows/src/compute-forward';
import { computeBoundingBox } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import type { FeatureCollection } from 'geojson';
import {
    CHICAGO_AREA,
    CHICAGO_PBF,
    MANHATTAN_AREA,
    MANHATTAN_PBF,
    MANHATTAN_CENTER,
    MANHATTAN_SHADOW_CRS,
} from '../../src/shadows/src/data';
import { prepareShadowScene, sampleBuildingSurfaces } from '../../src/shadows/src/geometry';
import { fillMissingBuildingHeights } from '../../src/shadows/src/data';
import { filterPillars } from '../../src/shadows/src/data';
import { AREA_DEPTH_BIAS_METERS, AREA_DEPTH_RESOLUTION, AREA_GRID_SIZE } from '../../src/shadows/src/compute-shadow';
import { buildPreviewGrid, gridSunDirection } from '../../src/shadows/src/grid';
import { computeDepthShadows } from './reference-depth';
import { computeInstantShadows } from '../../src/shadows/src/compute-raycast';

/** Local-PBF full-area GPU validation; reports disagreement without treating rasterization as exact. */
export async function runWebGpuCases() {
    const manhattan = new URL(import.meta.url).searchParams.has('manhattan');
    const crs = manhattan ? MANHATTAN_SHADOW_CRS : undefined;
    const db = new AutkDb();
    await db.init();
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
    const sun = gridSunDirection('2024-06-21T18:07:30Z', manhattan ? MANHATTAN_CENTER : undefined, crs);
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
    if (!migrated.blocked?.every((value, i) => value === repeat.blocked![i]))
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
    const groundIndexes = Array.from({ length: 128 }, (_, index) => Math.floor((index * ground.length) / 128));
    const surfaceIndexes = Array.from(
        { length: Math.min(128, surfaces.length) },
        (_, index) => ground.length + Math.floor((index * surfaces.length) / 128),
    );
    const indexes = [...groundIndexes, ...surfaceIndexes];
    // Offset reference rays by the depth-map bias to avoid counting a receiver's own surface.
    const rayStart = performance.now();
    const reference = await computeInstantShadows(
        indexes.map((index) => {
            const point = receivers[index];
            return [
                point[0] + sun[0] * AREA_DEPTH_BIAS_METERS,
                point[1] + sun[1] * AREA_DEPTH_BIAS_METERS,
                point[2] + sun[2] * AREA_DEPTH_BIAS_METERS,
            ];
        }),
        sun,
        scene.triangles,
    );
    const rayMs = performance.now() - rayStart;
    const disagreements = indexes.filter((index, offset) => depth[index] !== reference[offset].status);
    const classifiedDisagreements = indexes.filter((index, offset) => {
        const normal = index < ground.length ? [0, 0, 1] : surfaces[index - ground.length].normal;
        const facesAway = normal[0] * sun[0] + normal[1] * sun[1] + normal[2] * sun[2] <= 0;
        return (depth[index] === 'shadow' || facesAway) !== (reference[offset].status === 'shadow' || facesAway);
    });
    const buildingCount = new Set(surfaces.map((surface) => surface.sourceId)).size;
    if (depth.length !== receivers.length || !buildingCount) throw new Error('Full-area result is incomplete.');
    return {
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
        comparedGround: groundIndexes.length,
        comparedSurface: surfaceIndexes.length,
        groundDisagreements: disagreements.filter((index) => index < ground.length).length,
        surfaceDisagreements: disagreements.filter((index) => index >= ground.length).length,
        classifiedGroundDisagreements: classifiedDisagreements.filter((index) => index < ground.length).length,
        classifiedSurfaceDisagreements: classifiedDisagreements.filter((index) => index >= ground.length).length,
        note: 'Samples are deterministic and not an accuracy guarantee; raw comparison does not classify back-facing surfaces.',
    };
}
