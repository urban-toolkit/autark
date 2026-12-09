import { accumulateShadows } from './accrual';
import { sampleBuildingSurfaces } from './scene';
import type { ShadowTriangle, ShadowVector } from './reference';

/**
 * Approximate building-level shadow durations using one area-weighted sample per mesh triangle.
 * A sample is back-facing or blocked; overlapping occluders are counted once. This is not an
 * exact surface integral or the paper's building contribution to a ground region.
 */
export async function computeBuildingAccrual(
    triangles: readonly ShadowTriangle[], dailyDirections: readonly (readonly ShadowVector[])[], sampleMinutes: number,
): Promise<Array<{ sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }>> {
    const samples = sampleBuildingSurfaces(triangles);
    const result = await accumulateShadows(samples.map(sample => sample.point), triangles, dailyDirections, sampleMinutes,
        samples.map(sample => sample.normal));
    const buildings = new Map<string, { sourceId: string; area: number; grossMinutes: number; continuousMinutes: number }>();
    samples.forEach((sample, index) => {
        const record = buildings.get(sample.sourceId) ?? { sourceId: sample.sourceId, area: 0, grossMinutes: 0, continuousMinutes: 0 };
        record.area += sample.area;
        record.grossMinutes += result.grossMinutes[index] * sample.area;
        record.continuousMinutes += result.continuousMinutes[index] * sample.area;
        buildings.set(sample.sourceId, record);
    });
    return [...buildings.values()].map(record => ({ ...record, grossMinutes: record.grossMinutes / record.area,
        continuousMinutes: record.continuousMinutes / record.area }));
}
