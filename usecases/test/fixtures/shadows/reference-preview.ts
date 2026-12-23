import { buildPreviewGrid, gridSunDirection, PREVIEW_SIZE } from '../../../src/shadows/src/grid';
import type { FeatureCollection } from 'geojson';
import { computeInstantShadows, selectShadowCasters } from '../../../src/shadows/src/compute-raycast';
import type { ShadowTriangle, ShadowVector } from '../../../src/shadows/src/geometry';
import { sampleBuildingSurfaces } from '../../../src/shadows/src/geometry';
import { accumulateShadows } from './reference-accrual';

export async function computeChicagoPreview(
    origin: [number, number],
    triangles: readonly ShadowTriangle[],
    timestamp: string,
): Promise<FeatureCollection<null>> {
    const direction = gridSunDirection(timestamp);
    if (direction[2] <= 0) throw new Error('The sun is below the horizon at this time in Chicago.');
    const grid = buildPreviewGrid(origin);
    const casters = selectShadowCasters(triangles, grid.receivers, [direction]);
    const results = await computeInstantShadows(grid.receivers, direction, casters);
    return {
        type: 'FeatureCollection',
        bbox: grid.bbox,
        features: [
            {
                type: 'Feature',
                geometry: null,
                properties: {
                    rasterResX: PREVIEW_SIZE,
                    rasterResY: PREVIEW_SIZE,
                    band_1: new Float32Array(results.map((result) => (result.status === 'shadow' ? 1 : 0))),
                },
            },
        ],
    };
}

/** Direct sampled baseline for consecutive daily UTC windows on ground and building surfaces. */
export async function computeChicagoAccrualPreview(
    origin: [number, number],
    triangles: readonly ShadowTriangle[],
    timestamp: string,
    hours: number,
    days = 1,
): Promise<{
    raster: FeatureCollection<null>;
    buildings: Array<{ sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }>;
    validMinutes: number;
}> {
    if (!Number.isSafeInteger(hours) || hours < 1 || hours > 4) throw new Error('Choose 1 to 4 whole hours.');
    if (!Number.isSafeInteger(days) || days < 1 || days > 7) throw new Error('Choose 1 to 7 whole days.');
    // Validate the explicit-offset input before deriving sample instants.
    gridSunDirection(timestamp);
    const start = new Date(timestamp).getTime();
    const step = 15;
    const dailyDirections = Array.from({ length: days }, (_, day) =>
        Array.from({ length: (hours * 60) / step }, (_, index) =>
            gridSunDirection(new Date(start + day * 86400000 + (index + 0.5) * step * 60000).toISOString()),
        ),
    );
    const grid = buildPreviewGrid(origin);
    const xs = grid.receivers.map((point) => point[0]);
    const ys = grid.receivers.map((point) => point[1]);
    const [xmin, xmax, ymin, ymax] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const inBounds = ({ vertices }: ShadowTriangle, margin: number) =>
        Math.max(...vertices.map((vertex) => vertex[0])) >= xmin - margin &&
        Math.min(...vertices.map((vertex) => vertex[0])) <= xmax + margin &&
        Math.max(...vertices.map((vertex) => vertex[1])) >= ymin - margin &&
        Math.min(...vertices.map((vertex) => vertex[1])) <= ymax + margin;
    const included = new Set(
        triangles.filter((triangle) => inBounds(triangle, 0)).map((triangle) => triangle.sourceId),
    );
    const surfaces = sampleBuildingSurfaces(triangles.filter((triangle) => included.has(triangle.sourceId)));
    const receivers = [...grid.receivers, ...surfaces.map((sample) => sample.point)];
    const casters = selectShadowCasters(triangles, receivers, dailyDirections.flat());
    const result = await accumulateShadows(receivers, casters, dailyDirections, step, [
        ...grid.receivers.map((): ShadowVector => [0, 0, 1]),
        ...surfaces.map((sample) => sample.normal),
    ]);
    if (result.validMinutes === 0) throw new Error('There is no daylight during this interval in Chicago.');
    const records = new Map<
        string,
        { sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }
    >();
    surfaces.forEach((sample, index) => {
        const record = records.get(sample.sourceId) ?? {
            sourceId: sample.sourceId,
            area: 0,
            grossMinutes: 0,
            continuousMinutes: 0,
        };
        record.area += sample.area;
        record.grossMinutes += result.grossMinutes[grid.receivers.length + index] * sample.area;
        record.continuousMinutes += result.continuousMinutes[grid.receivers.length + index] * sample.area;
        records.set(sample.sourceId, record);
    });
    const buildings = [...records.values()].map((record) => ({
        ...record,
        grossMinutes: record.grossMinutes / record.area,
        continuousMinutes: record.continuousMinutes / record.area,
    }));
    return {
        raster: {
            type: 'FeatureCollection',
            bbox: grid.bbox,
            features: [
                {
                    type: 'Feature',
                    geometry: null,
                    properties: {
                        rasterResX: PREVIEW_SIZE,
                        rasterResY: PREVIEW_SIZE,
                        gross: new Float32Array(result.grossMinutes.slice(0, grid.receivers.length)),
                        continuous: new Float32Array(result.continuousMinutes.slice(0, grid.receivers.length)),
                    },
                },
            ],
        },
        buildings,
        validMinutes: result.validMinutes,
    };
}
