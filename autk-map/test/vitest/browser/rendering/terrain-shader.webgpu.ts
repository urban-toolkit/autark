import { expect, test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { heightAt } from '../../../../src/height-source';
import { buildSource, cpuNormal, CELLS, runTerrainProbes, type Probe } from '../../../fixtures/terrain-probes';

const source = buildSource();
const size = 64;
const cell = size / CELLS;

// The shader packs the normal in xyz and height in w.
type Vertex = [number, number, number, number];

function cpuVertex(x: number, y: number, spacing: number): Vertex {
    return [...cpuNormal(source, x, y, spacing), heightAt(source, x, y)];
}

function gpuVertex(output: Float32Array, index: number): Vertex {
    const start = 4 * index;
    return [output[start]!, output[start + 1]!, output[start + 2]!, output[start + 3]!];
}

function expectVertex(actual: Vertex, expected: Vertex, label: string) {
    expect(actual[3], label + ' height').toBeCloseTo(expected[3], 2);
    for (let k = 0; k < 3; k++) {
        expect(actual[k], label + ' normal ' + k).toBeCloseTo(expected[k]!, 3);
    }
}

function interpolate(a: Vertex, b: Vertex, t: number): Vertex {
    const mix = (k: number) => (1 - t) * a[k]! + t * b[k]!;
    const length = Math.hypot(mix(0), mix(1), mix(2));
    return [mix(0) / length, mix(1) / length, mix(2) / length, mix(3)];
}

function fineEdge(gap: number): Probe[] {
    return Array.from({ length: CELLS + 1 }, (_, j): Probe => ({
        origin: [0, 0], size, local: [1, j / CELLS], seams: [0, gap, 0, 0],
    }));
}

test('terrain heights and normals match the CPU away from seams', gpuCase(async () => {
    const probes: Probe[] = [];
    for (let i = 0; i < 40; i++) {
        probes.push({ origin: [-40 + i * 3, -30 + i * 2], size, local: [(i % 7) / 7, (i % 5) / 5], seams: [0, 0, 0, 0] });
    }
    const output = await runTerrainProbes(source, probes);
    probes.forEach(({ origin, local }, i) => {
        const expected = cpuVertex(origin[0] + local[0] * size, origin[1] + local[1] * size, cell);
        expectVertex(gpuVertex(output, i), expected, 'Probe ' + i);
    });
    return { probes: probes.length };
}));

test('terrain seams interpolate the neighboring CPU heights and normals across level gaps', gpuCase(async () => {
    const gaps = [1, 2, 3, 6];
    const probes = gaps.flatMap(fineEdge);
    const output = await runTerrainProbes(source, probes);
    probes.forEach(({ local, seams }, i) => {
        const spacing = cell * 2 ** seams[1];
        const y = local[1] * size;
        const lower = Math.floor(y / spacing) * spacing;
        const a = cpuVertex(size, lower, spacing);
        const b = cpuVertex(size, lower + spacing, spacing);
        expectVertex(gpuVertex(output, i), interpolate(a, b, (y - lower) / spacing), 'Seam probe ' + i);
    });
    return { probes: probes.length, gaps };
}));

test('adjacent GPU patches meet at the same heights and normals along their shared edge', gpuCase(async () => {
    // Both patches meet at x = 64. Each coarse interval spans four fine cells.
    const gap = 2;
    const ratio = 2 ** gap;
    const coarse = Array.from({ length: CELLS + 1 }, (_, j): Probe => ({
        origin: [size, 0], size: size * ratio, local: [0, j / CELLS], seams: [0, 0, 0, 0],
    }));
    const fine = fineEdge(gap);
    const output = await runTerrainProbes(source, [...coarse, ...fine]);
    for (let j = 0; j <= CELLS; j++) {
        const lower = Math.floor(j / ratio);
        const a = gpuVertex(output, lower);
        const b = gpuVertex(output, lower + 1);
        const expected = interpolate(a, b, j / ratio - lower);
        expectVertex(gpuVertex(output, coarse.length + j), expected, 'Shared vertex ' + j);
    }
    return { probes: coarse.length + fine.length, sharedVertices: fine.length };
}));
