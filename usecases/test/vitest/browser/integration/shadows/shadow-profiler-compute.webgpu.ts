import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { accumulateSourceAttributionAsync } from '../../../../../src/shadows/src/compute-attribution';
import { accumulateSourceAttribution } from '../../../../fixtures/shadows/reference-attribution';
import { computeAreaShadows } from '../../../../../src/shadows/src/compute-shadow';
import { AnalysisScenes } from '../../../../../src/shadows/src/compute-scene';
import {
    DirectionShadowCache,
    buildDirectionGraph,
    evaluateDirectionGraph,
} from '../../../../../src/shadows/src/compute-temporal';
import { PREVIEW_BOUNDS } from '../../../../../src/shadows/src/grid';
import type { ShadowTriangle, ShadowVector } from '../../../../../src/shadows/src/geometry';
import { computeInverseAccrual } from '../../../../../src/shadows/src/compute-inverse';

function check(value: unknown, message: string) {
    if (!value) throw new Error(message);
}
async function runWebGpuCases() {
    const east: ShadowVector = [Math.SQRT1_2, 0, Math.SQRT1_2];
    const wall = (x: number): ShadowTriangle[] => [
        {
            sourceId: 'wall' + x,
            vertices: [
                [x, -10, 0],
                [x, 10, 0],
                [x, 10, 20],
            ],
        },
        {
            sourceId: 'wall' + x,
            vertices: [
                [x, -10, 0],
                [x, 10, 20],
                [x, -10, 20],
            ],
        },
    ];
    const receivers: ShadowVector[] = [
        [5, 0, 0],
        [15, 0, 0],
        [-5, 0, 0],
    ];
    const many = Array.from({ length: 12 }, (_, i) => wall(i + 1)).flat();
    const start = performance.now();
    for (const rule of ['nearest', 'overlap'] as const) {
        for (const triangles of [wall(20), many]) {
            const days = [
                [east, east],
                [[0, 0, -1] as ShadowVector, east],
            ];
            const reference = accumulateSourceAttribution(receivers, triangles, days, 30, 100, { rule });
            const gpu = await accumulateSourceAttributionAsync(receivers, triangles, days, 30, 100, {
                rule,
                clusterToleranceDegrees: 0,
            });
            check(
                gpu.unionShadowedAreaM2 === reference.unionShadowedAreaM2 &&
                    JSON.stringify(gpu.contributions) === JSON.stringify(reference.contributions),
                'Attribution mismatch ' + rule,
            );
        }
    }
    const attributionMs = performance.now() - start;
    const graph = buildDirectionGraph([Array(19).fill(east), Array(20).fill(east)]);
    const runs = await evaluateDirectionGraph(30000, graph, 15, async () => new Uint8Array(30000).fill(1));
    check(runs.grossMinutes[1] === 292.5 && runs.continuousMinutes[1] === 300, 'Broken day boundary');
    const scenes = new AnalysisScenes(),
        cache = new DirectionShadowCache();
    const query = () =>
        computeAreaShadows([450000, 4636000], many, PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 1, 1, {
            gridSize: 4,
            scenes,
            cache,
            sceneKey: 'fixture',
        });
    try {
        const first = await query(),
            second = await query();
        check(
            first.evaluatedSamples === 4 && second.cacheHits === 4 && second.evaluatedSamples === 0,
            'Expected cache reuse',
        );
        check(JSON.stringify(first.buildings) === JSON.stringify(second.buildings), 'Cached result changed');
    } finally {
        scenes.clear();
    }
    const inverse = await computeInverseAccrual(
        { bounds: [-4, -2, 0, 2], width: 4, height: 4 },
        wall(1),
        Array(35).fill(east),
        1,
    );
    check(
        inverse.continuousMinutes.every((v) => v === 35),
        'Inverse runs must span the 32-bit boundary',
    );
    return { attributionMs, overlapRetry: true, cache: true, temporalRuns: true };
}

test('shadow profiler compute', gpuCase(runWebGpuCases));
