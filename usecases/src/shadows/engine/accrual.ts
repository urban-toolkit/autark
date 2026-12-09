import { computeInstantShadows } from './instant';
import type { ShadowTriangle, ShadowVector } from './reference';

/** Direct per-sample GPU reference, not the paper's optimized Shadow Accrual Maps algorithm. */
export async function accumulateShadows(
    receivers: readonly ShadowVector[], triangles: readonly ShadowTriangle[],
    dailyDirections: readonly (readonly ShadowVector[])[], sampleMinutes: number,
    receiverNormals?: readonly ShadowVector[],
    trace: typeof computeInstantShadows = computeInstantShadows,
): Promise<{ grossMinutes: number[]; continuousMinutes: number[]; validMinutes: number }> {
    if (!dailyDirections.length || dailyDirections.some(day => !day.length)) throw new Error('Each day needs at least one sample.');
    if (!Number.isFinite(sampleMinutes) || sampleMinutes <= 0) throw new Error('Sample duration must be positive.');
    if (receiverNormals && (receiverNormals.length !== receivers.length || receiverNormals.some(normal =>
        !normal.every(Number.isFinite) || Math.hypot(...normal) === 0))) throw new Error('Provide a finite nonzero normal for every receiver.');
    const grossMinutes = receivers.map(() => 0);
    const continuousMinutes = receivers.map(() => 0);
    let validMinutes = 0;
    for (const day of dailyDirections) {
        const run = receivers.map(() => 0);
        for (const direction of day) {
            const results = await trace(receivers, direction, triangles);
            if (results.length !== receivers.length) throw new Error('GPU result must match receiver count.');
            if (results.some(result => result.status !== 'no-daylight')) validMinutes += sampleMinutes;
            results.forEach((result, index) => {
                const normal = receiverNormals?.[index];
                const facesAway = normal && normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2] <= 0;
                if (result.status !== 'no-daylight' && (result.status === 'shadow' || facesAway)) {
                    grossMinutes[index] += sampleMinutes;
                    run[index] += sampleMinutes;
                    continuousMinutes[index] = Math.max(continuousMinutes[index], run[index]);
                } else run[index] = 0;
            });
        }
    }
    return { grossMinutes: grossMinutes.map(value => value / dailyDirections.length), continuousMinutes, validMinutes };
}
