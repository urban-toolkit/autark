import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { computeAreaShadows } from '../../../../../src/shadows/src/compute-shadow';
import { computeDepthShadows } from '../../../../fixtures/shadows/reference-depth';
import { computeForwardAccrual, interpolateIntervalDirections } from '../../../../../src/shadows/src/compute-forward';
import { PREVIEW_BOUNDS } from '../../../../../src/shadows/src/grid';
import type { ShadowTriangle, ShadowVector } from '../../../../../src/shadows/src/geometry';

/** Hardware WebGPU verification of Task 8: Forward Shadow Accrual Maps vs conventional per-sample depth maps. */
async function runWebGpuCases() {
    const assert = (cond: boolean, msg: string) => { if (!cond) throw new Error(msg); };
    const checks: string[] = [];

    // Scene: a 25 m tall tower at x in [10, 20], y in [-10, 10], plus a low 8 m roof beside it at x in [-10, 0].
    const box = (sourceId: string, x0: number, x1: number, y0: number, y1: number, h: number): ShadowTriangle[] => [
        // Roof
        { sourceId, vertices: [[x0, y0, h], [x1, y0, h], [x1, y1, h]] },
        { sourceId, vertices: [[x0, y0, h], [x1, y1, h], [x0, y1, h]] },
        // Four walls
        { sourceId, vertices: [[x0, y0, 0], [x1, y0, 0], [x1, y0, h]] },
        { sourceId, vertices: [[x0, y0, 0], [x1, y0, h], [x0, y0, h]] },
        { sourceId, vertices: [[x1, y0, 0], [x1, y1, 0], [x1, y1, h]] },
        { sourceId, vertices: [[x1, y0, 0], [x1, y1, h], [x1, y0, h]] },
        { sourceId, vertices: [[x1, y1, 0], [x0, y1, 0], [x0, y1, h]] },
        { sourceId, vertices: [[x1, y1, 0], [x0, y1, h], [x1, y1, h]] },
        { sourceId, vertices: [[x0, y1, 0], [x0, y0, 0], [x0, y0, h]] },
        { sourceId, vertices: [[x0, y1, 0], [x0, y0, h], [x0, y1, h]] },
    ];

    const triangles: ShadowTriangle[] = [
        ...box('tall-tower', 10, 20, -10, 10, 25),
        ...box('low-roof', -10, 0, -10, 10, 8),
    ];

    // Receivers on both ground (z = 0) and the adjacent 8 m roof (z = 8.05).
    const receivers: ShadowVector[] = [
        [-20, 0, 0], [-15, 0, 0], [-5, 0, 8.05], [-2, 0, 8.05], [5, 0, 0], [30, 0, 0],
    ];

    // 8 interpolated sun directions sweeping from low east to high south-east.
    const directions = interpolateIntervalDirections([0.85, 0.1, 0.52], [0.45, -0.35, 0.82], 8);
    const stepMinutes = 15;

    // 1. Conventional per-sample depth map baseline
    const baselineGross = receivers.map(() => 0);
    const baselineCont = receivers.map(() => 0);
    const run = receivers.map(() => 0);
    for (const dir of directions) {
        const statuses = await computeDepthShadows(receivers, dir, triangles, { resolution: 512, biasMeters: 0.05 });
        statuses.forEach((st, i) => {
            if (st === 'shadow') {
                baselineGross[i] += stepMinutes;
                run[i] += stepMinutes;
                baselineCont[i] = Math.max(baselineCont[i], run[i]);
            } else {
                run[i] = 0;
            }
        });
    }

    // 2. Single-batch Forward Shadow Accrual Map (8 slices in 1 instanced draw)
    const forward = await computeForwardAccrual(receivers, triangles, directions, stepMinutes, {
        resolution: 512,
        biasMeters: 0.05,
        maxSlicesPerBatch: 8,
    });
    assert(forward.batchCount === 1, `Expected 1 GPU batch, got ${forward.batchCount}`);
    for (let i = 0; i < receivers.length; i++) {
        assert(
            Math.abs(forward.grossMinutes[i] - baselineGross[i]) <= stepMinutes,
            `Receiver ${i} gross mismatch: forward=${forward.grossMinutes[i]} vs baseline=${baselineGross[i]}`,
        );
        assert(
            Math.abs(forward.continuousMinutes[i] - baselineCont[i]) <= stepMinutes,
            `Receiver ${i} continuous mismatch: forward=${forward.continuousMinutes[i]} vs baseline=${baselineCont[i]}`,
        );
    }
    checks.push('Single-batch 8-slice Forward Shadow Accrual matches per-sample depth baseline on ground and roof receivers');

    // 3. Multi-batch stitching check (maxSlicesPerBatch = 3 -> 3 batches stitched via prefix/longest/suffix)
    const batched = await computeForwardAccrual(receivers, triangles, directions, stepMinutes, {
        resolution: 512,
        biasMeters: 0.05,
        maxSlicesPerBatch: 3,
    });
    assert(batched.batchCount === 3, `Expected 3 GPU batches, got ${batched.batchCount}`);
    for (let i = 0; i < receivers.length; i++) {
        assert(batched.grossMinutes[i] === forward.grossMinutes[i], `Batched gross mismatch at ${i}`);
        assert(batched.continuousMinutes[i] === forward.continuousMinutes[i], `Batched continuous stitching mismatch at ${i}`);
    }
    checks.push('Multi-batch Forward Accrual (3 batches) stitches gross and continuous runs identically to single-batch');

    // Exercise the application's opt-in path, including its surface and raster aggregation.
    const area = await computeAreaShadows(
        [450000, 4636000], triangles, PREVIEW_BOUNDS, '2024-06-21T18:00:00Z', 0, 1,
        { method: 'forward', gridSize: 4 },
    );
    assert(area.validMinutes === 1 && area.evaluatedSamples === 1, 'Expected one daylight sample');
    const raster = area.raster.features[0].properties!;
    assert(raster.gross.length === 16 && raster.continuous.length === 16, 'Expected a 4 by 4 ground grid');
    assert(area.buildings.length === 2 && area.buildings.every(b =>
        b.grossMinutes > 0 && b.grossMinutes <= 1 && b.grossMinutes === b.continuousMinutes),
    'Expected one sample of area-weighted surface exposure for each building');
    checks.push('Forward area query returns a ground grid and area-weighted building results');

    return { status: 'passed', checks };
}

test('shadow profiler forward', gpuCase(runWebGpuCases));
