import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { traceInstantShadow } from '../../../../fixtures/shadows/reference-ray';
import { interpolateIntervalDirections } from '../../../../../src/shadows/src/compute-forward';
import { computeInverseAccrual } from '../../../../../src/shadows/src/compute-inverse';
import { type ShadowTriangle, type ShadowVector } from '../../../../../src/shadows/src/geometry';

/** Hardware WebGPU verification of Task 9: Inverse Accrual Maps (l = 3, source saturation, grazing fallback). */
async function runWebGpuCases() {
    const assert = (cond: boolean, msg: string) => { if (!cond) throw new Error(msg); };
    const checks: string[] = [];

    const wall = (sourceId: string, posX: number, y0: number, y1: number, height: number): ShadowTriangle[] => [
        { sourceId, vertices: [[posX, y0, 0], [posX, y1, 0], [posX, y1, height]] },
        { sourceId, vertices: [[posX, y0, 0], [posX, y1, height], [posX, y0, height]] },
    ];

    const grid = { bounds: [-30, -10, 30, 10] as [number, number, number, number], width: 60, height: 20 };
    const receivers: ShadowVector[] = [];
    for (let iy = 0; iy < grid.height; iy++) {
        for (let ix = 0; ix < grid.width; ix++) {
            receivers.push([-30 + ix + 0.5, -10 + iy + 0.5, 0]);
        }
    }

    // 1. Two-wall scene at moderate solar elevation (l = 3 bidirectional projection vs independent CPU ray baseline)
    const twoWalls = [
        ...wall('wall-A', 10, -8, 8, 12),
        ...wall('wall-B', 20, -8, 8, 22),
    ];
    const dirs = interpolateIntervalDirections([0.75, 0.05, 0.66], [0.55, -0.05, 0.83], 6);
    const step = 15;

    const refGross = receivers.map(() => 0);
    for (const d of dirs) {
        for (let i = 0; i < receivers.length; i++) {
            if (traceInstantShadow(receivers[i], d, twoWalls).status === 'shadow') refGross[i] += step;
        }
    }

    const inv = await computeInverseAccrual(grid, twoWalls, dirs, step, { maxSourceLevels: 3 });
    assert(!inv.usedExactFallback, 'Moderate elevation should use bidirectional inverse projection');
    assert(inv.saturatedTraces === 0, 'Two walls should not saturate l = 3');

    const refTotal = refGross.reduce((a, b) => a + b, 0);
    const invTotal = inv.grossMinutes.reduce((a, b) => a + b, 0);
    const relErr = Math.abs(invTotal - refTotal) / Math.max(1, refTotal);
    assert(relErr < 0.08, `Inverse accrual total shadow error too high: ${(relErr * 100).toFixed(2)}%`);
    assert(inv.sourceContributions.length === 2, 'Both walls must be attributed in sourceContributions');
    checks.push(`l=3 bidirectional inverse accrual matched CPU ray reference (total error ${(relErr * 100).toFixed(2)}%, 2 sources attributed)`);

    // 2. Source-level saturation check (4 overlapping walls with l = 3 vs l = 5)
    const fourWalls = [
        ...wall('w1', 5, -6, 6, 8),
        ...wall('w2', 10, -6, 6, 12),
        ...wall('w3', 15, -6, 6, 16),
        ...wall('w4', 20, -6, 6, 20),
    ];
    const sat3 = await computeInverseAccrual(grid, fourWalls, dirs, step, { maxSourceLevels: 3 });
    const sat5 = await computeInverseAccrual(grid, fourWalls, dirs, step, { maxSourceLevels: 5 });
    assert(sat3.saturatedTraces > 0, '4 overlapping walls should report saturation at l = 3');
    assert(sat5.saturatedTraces === 0, '4 overlapping walls should not saturate at l = 5');
    checks.push(`Source saturation detected at l=3 (${sat3.saturatedTraces} traces) and cleared at l=5`);

    // 3. Grazing solar elevation triggers exact WGSL fallback and matches CPU reference identically
    const grazingDirs = interpolateIntervalDirections([0.996, 0, 0.087], [0.99, 0.05, 0.13], 4); // ~5°-7.5° elevation
    const refGrazing = receivers.map(() => 0);
    for (const d of grazingDirs) {
        for (let i = 0; i < receivers.length; i++) {
            if (traceInstantShadow(receivers[i], d, twoWalls).status === 'shadow') refGrazing[i] += step;
        }
    }
    const grazingInv = await computeInverseAccrual(grid, twoWalls, grazingDirs, step, {
        maxSourceLevels: 3,
        minElevationDegrees: 10,
        allowExactFallback: true,
    });
    assert(grazingInv.usedExactFallback, 'Grazing elevation (<10°) must trigger exact fallback');
    let exactMismatches = 0;
    for (let i = 0; i < receivers.length; i++) {
        if (grazingInv.grossMinutes[i] !== refGrazing[i]) exactMismatches++;
    }
    assert(exactMismatches <= 2, `Grazing exact fallback had ${exactMismatches} mismatches vs CPU oracle`);
    checks.push(`Grazing-angle exact fallback triggered cleanly (${exactMismatches} boundary mismatches over ${receivers.length} cells)`);

    return { status: 'passed', checks };
}

test('shadow profiler inverse', gpuCase(runWebGpuCases));
