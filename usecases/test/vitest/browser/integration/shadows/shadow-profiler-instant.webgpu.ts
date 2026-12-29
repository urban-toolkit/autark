import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import type { ShadowTriangle, ShadowVector } from '../../../../../src/shadows/src/geometry';
import { computeInstantShadows } from '../../../../../src/shadows/src/compute-raycast';
import { prepareShadowScene, sampleBuildingSurfaces } from '../../../../../src/shadows/src/geometry';
import { solarPosition } from '../../../../../src/shadows/src/solar';
import { accumulateShadows } from '../../../../fixtures/shadows/reference-accrual';

async function runWebGpuCases() {
    if (!await navigator.gpu?.requestAdapter()) throw new Error('WebGPU is required.');
    const wall: ShadowTriangle[] = [
        { sourceId: 'near', vertices: [[0, 0, 0], [0, 2, 0], [0, 2, 10]] },
        { sourceId: 'near', vertices: [[0, 0, 0], [0, 2, 10], [0, 0, 10]] },
    ];
    const far = wall.map(triangle => ({ ...triangle, sourceId: 'far',
        vertices: triangle.vertices.map(([x, y, z]) => [x + 4, y, z]) as ShadowTriangle['vertices'] }));
    const points: ShadowVector[] = [[-9, 1, 0], [-11, 1, 0], [3, 1, 0], [-5, 3, 0], [-1, 1, 0]];
    for (const direction of [[1, 0, 1], [1, 0, 0.1], [0, 0, 1], [1, 0, -1]] as ShadowVector[]) {
        const expected = points.map(point => traceInstantShadow(point, direction, [...far, ...wall]));
        const result = await computeInstantShadows(points, direction, [...far, ...wall]);
        if (JSON.stringify(result) !== JSON.stringify(expected)) {
            throw new Error(`GPU mismatch for ${direction}: ${JSON.stringify({ expected, result })}`);
        }
    }
    const accumulated = await accumulateShadows([[-1, 1, 0], [-1, 1, 20]], wall,
        [[[1, 0, 1], [-1, 0, 1], [1, 0, 1]]], 1);
    if (JSON.stringify(accumulated.grossMinutes) !== JSON.stringify([2, 0])
        || JSON.stringify(accumulated.continuousMinutes) !== JSON.stringify([1, 0])) {
        throw new Error(`GPU accumulation failed: ${JSON.stringify(accumulated)}`);
    }
    const empty = await computeInstantShadows(points, [1, 0, 1], []);
    if (empty.some(value => value.status !== 'sunlit')) throw new Error('Empty scene must be sunlit.');
    const offset: ShadowVector = [500000.123, 4630000.456, 0];
    const shifted = wall.map(triangle => ({ ...triangle,
        vertices: triangle.vertices.map(vertex => vertex.map((value, axis) => value + offset[axis])) as unknown as ShadowTriangle['vertices'] }));
    const coincident = shifted.map(triangle => ({ ...triangle, sourceId: 'another' }));
    const shiftedPoint: ShadowVector = [offset[0] - 9, offset[1] + 1, 0];
    const tied = [...shifted, ...coincident];
    const actual = await computeInstantShadows([shiftedPoint], [1, 0, 1], tied);
    const expected = traceInstantShadow(shiftedPoint, [1, 0, 1], tied);
    if (JSON.stringify(actual[0]) !== JSON.stringify(expected)) throw new Error('Rebasing or equal-distance source tie failed.');
    const scene = prepareShadowScene({ type: 'FeatureCollection', features: [{ type: 'Feature', id: 'chicago-building',
        properties: { height: null, 'building:height': 30, min_height: 5 }, geometry: { type: 'Polygon', coordinates: [[[-87.63, 41.88], [-87.6298, 41.88],
            [-87.6298, 41.8802], [-87.63, 41.8802], [-87.63, 41.88]]] } }] }, 'EPSG:4326');
    const sun = solarPosition('2024-06-21T18:00:00Z', 41.88, -87.63);
    const altitude = sun.elevationDegrees * Math.PI / 180, azimuth = sun.azimuthDegrees * Math.PI / 180;
    const direction: ShadowVector = [Math.sin(azimuth) * Math.cos(altitude), Math.cos(azimuth) * Math.cos(altitude), Math.sin(altitude)];
    const sunResult = await computeInstantShadows([[0, 0, 0]], direction, scene.triangles);
    if (sunResult[0]?.status !== 'shadow') throw new Error('Chicago building must shadow its ground footprint.');
    const surfaces = sampleBuildingSurfaces(scene.triangles);
    const surfaceResult = await accumulateShadows(surfaces.map(sample => sample.point), scene.triangles,
        [[direction]], 10, surfaces.map(sample => sample.normal));
    const roofs = surfaces.flatMap((sample, index) => sample.normal[2] > 0.9 ? [surfaceResult.grossMinutes[index]] : []);
    const shadedSides = surfaces.flatMap((sample, index) => sample.normal[0] * direction[0] + sample.normal[1] * direction[1] < -0.1
        && Math.abs(sample.normal[2]) < 0.1 ? [surfaceResult.grossMinutes[index]] : []);
    if (!roofs.length || !shadedSides.length || roofs.some(value => value !== 0) || shadedSides.some(value => value !== 10)) {
        throw new Error(`Building surface orientation failed: ${JSON.stringify({ roofs, shadedSides })}`);
    }
    return { checks: ['analytic shadow length and direction', 'nearest occluder', 'nighttime', 'empty scene',
        'local origin precision and source ties', 'Chicago metric mesh with solar direction',
        'ground and building surface accumulation', 'CPU/GPU agreement'] };
}

test('shadow profiler instant', gpuCase(runWebGpuCases));
