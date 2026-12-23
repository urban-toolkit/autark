import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { computeDepthShadows } from '../../../../fixtures/shadows/reference-depth';
import type { ShadowTriangle, ShadowVector } from '../../../../../src/shadows/src/geometry';

async function runWebGpuCases() {
    const wall: ShadowTriangle[] = [
        { sourceId: 'wall', vertices: [[0, -4, 0], [0, 4, 0], [0, 4, 10]] },
        { sourceId: 'wall', vertices: [[0, -4, 0], [0, 4, 10], [0, -4, 10]] },
        { sourceId: 'roof', vertices: [[0, -4, 10], [4, -4, 10], [4, 4, 10]] },
        { sourceId: 'roof', vertices: [[0, -4, 10], [4, 4, 10], [0, 4, 10]] },
    ];
    const receivers: ShadowVector[] = [[-5, 0, 0], [-12, 0, 0], [3, 0, 0], [-3, 0, 4], [2, 0, 10], [0, 1, 5], [-5, 8, 0]];
    for (const sun of [[1, 0, 1], [1, 0.1, 0.5], [0, 0, 1]] as ShadowVector[]) {
        // The facade lies exactly on the roof edge for a vertical sun, where raster edge rules differ.
        const samples = sun[0] === 0 ? receivers.filter((_, index) => index !== 5) : receivers;
        const expected = samples.map(point => traceInstantShadow(point, sun, wall).status);
        const actual = await computeDepthShadows(samples, sun, wall, { resolution: 1024, biasMeters: 0.05 });
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`Depth mismatch: ${JSON.stringify({ sun, expected, actual })}`);
    }
    const far: ShadowTriangle[] = wall.map(triangle => ({ ...triangle, vertices: triangle.vertices.map(([x, y, z]) => [x + 2000, y, z + 290]) as ShadowTriangle['vertices'] }));
    const lowSun: ShadowVector = [1, 0, 0.15];
    const distantReceiver: ShadowVector[] = [[0, 0, 0], [0, 20, 0]];
    const distant = await computeDepthShadows(distantReceiver, lowSun, far, { resolution: 1024 });
    const expected = distantReceiver.map(point => traceInstantShadow(point, lowSun, far).status);
    if (!expected.includes('shadow') || JSON.stringify(distant) !== JSON.stringify(expected)) throw new Error(`Distant caster mismatch: ${JSON.stringify({ expected, distant })}`);
    const taller: ShadowTriangle[] = wall.slice(0, 2).map(triangle => ({ sourceId: 'taller',
        vertices: triangle.vertices.map(([x, y, z]) => [x + 5, y, z * 4]) as ShadowTriangle['vertices'] }));
    const roofReceivers: ShadowVector[] = [[2, 0, 10], [1, 0, 10]];
    const expectedRoof = roofReceivers.map(point => traceInstantShadow(point, [1, 0, 1], [...wall, ...taller]).status);
    const shadowedRoof = await computeDepthShadows(roofReceivers, [1, 0, 1], [...wall, ...taller], { resolution: 1024 });
    if (!expectedRoof.includes('shadow') || JSON.stringify(shadowedRoof) !== JSON.stringify(expectedRoof)) {
        throw new Error(`Elevated receiver mismatch: ${JSON.stringify({ expectedRoof, shadowedRoof })}`);
    }
    const offset: ShadowVector = [500000.123, 4630000.456, 0];
    const shiftedWall = wall.map(triangle => ({ ...triangle, vertices: triangle.vertices.map(point =>
        point.map((value, axis) => value + offset[axis])) as ShadowTriangle['vertices'] }));
    const shiftedReceivers = receivers.map(point => point.map((value, axis) => value + offset[axis]) as ShadowVector);
    const shiftedResult = await computeDepthShadows(shiftedReceivers, [1, 0, 1], shiftedWall, { resolution: 1024 });
    const shiftedExpected = receivers.map(point => traceInstantShadow(point, [1, 0, 1], wall).status);
    if (JSON.stringify(shiftedResult) !== JSON.stringify(shiftedExpected)) throw new Error('World coordinate rebasing failed.');
    if (JSON.stringify(await computeDepthShadows(receivers, [1, 0, -1], wall)) !== JSON.stringify(receivers.map(() => 'no-daylight'))) throw new Error('Nighttime mismatch.');
    if (JSON.stringify(await computeDepthShadows(receivers, [1, 0, 1], [])) !== JSON.stringify(receivers.map(() => 'sunlit'))) throw new Error('Empty scene mismatch.');
    return { checks: ['ground and elevated receivers', 'roof and facade self-shadowing', 'shadowed elevated roof',
        'off-ROI distant caster', 'world-coordinate rebasing', 'night and empty scenes', 'CPU ray agreement'] };
}

test('shadow profiler depth', gpuCase(runWebGpuCases));
