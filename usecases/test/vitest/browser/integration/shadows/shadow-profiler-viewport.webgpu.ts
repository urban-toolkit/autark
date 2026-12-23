import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { AutkComputeEngine, type Vector3 } from '@urban-toolkit/autk-compute';
import { packCasters } from '../../../../../src/shadows/src/compute-raycast';

/**
 * One synthetic hour on a flat square. A one-meter wall at x=0 casts a
 * moving shadow with an analytical boundary at -tan(angle from vertical).
 * This checks viewport composition independently of solar ephemerides.
 */
async function runWebGpuCases() {
    const size = 800;
    const { mesh } = packCasters([
        {
            sourceId: 'wall',
            vertices: [
                [0, -2, 0],
                [0, 2, 0],
                [0, 2, 1],
            ],
        },
        {
            sourceId: 'wall',
            vertices: [
                [0, -2, 0],
                [0, 2, 1],
                [0, -2, 1],
            ],
        },
    ]);
    const engine = new AutkComputeEngine();
    const ground = {
        mesh: {
            positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
            indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        },
    };
    const scenes: { dispose(): Promise<void> }[] = [];
    try {
        const depth = await engine.prepareRender({ mesh });
        scenes.push(depth);
        const rays = await engine.prepareRaycast({ mesh });
        scenes.push(rays);
        const angle = (minute: number) => (Math.PI / 180) * (25 + (minute * 10) / 60);
        const sun = (minute: number): Vector3 => [Math.sin(angle(minute)), 0, Math.cos(angle(minute))];
        const samples = [0, 31, 32, 59];
        const { masks, checks } = await engine.workspace(async (gpu) => {
            const { position: positions, valid } = await gpu.renderPipeline({
                ...ground,
                output: ['position', 'valid'],
                width: size,
                height: size,
                camera: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0.5, 1],
            });
            const hour = await depth.runGpu(gpu, {
                receivers: {
                    positions,
                    valid,
                    bounds: [
                        [-1, -1, 0],
                        [1, 1, 0],
                    ],
                },
                sampling: { type: 'directional-interval', start: sun(0), end: sun(60), samples: 60, includeEnd: false },
                // Synthetic homography with a positive denominator over the visible region.
                projection: [0.8, 0, 0.12, 0, 0.8, 0, 0, 0, 1],
                resolution: 1024,
                biasMeters: 0,
                output: 'masks',
            });
            const endpoints = await rays.runGpu(gpu, {
                origins: positions,
                valid,
                query: { type: 'any' },
                sampling: { type: 'directions', directions: samples.map(sun) },
            });
            const flags = await gpu.map({
                inputs: [endpoints],
                rows: size * size,
                cols: samples.length,
                kind: 'u32',
                body: 'return x0[i*6u];',
            });
            return { masks: await gpu.read(hour), checks: await gpu.read(flags) };
        });
        let differences = 0,
            rayDifferences = 0,
            maxErrorMinutes = 0;
        const tips = Array.from({ length: 60 }, (_, m) => -Math.tan(angle(m)));
        for (let i = 0; i < size * size; i++) {
            const x = (((i % size) + 0.5) * 2) / size - 1;
            const offset = i * 6;
            let count = 0,
                expected = 0,
                first = 60;
            for (let m = 0; m < 60; m++) {
                const blocked = (masks[offset + 4 + (m >>> 5)] >>> (m & 31)) & 1;
                const truth = +(x < 0 && x >= tips[m]);
                expected += truth;
                if (blocked !== truth) {
                    differences++;
                    if (Math.min(Math.abs(x), Math.abs(x - tips[m])) > 4 / size)
                        throw new Error('Depth discrepancy beyond two screen pixels at ' + [i, m]);
                }
                if (blocked) first = Math.min(first, m);
                count += blocked;
            }
            for (let j = 0; j < samples.length; j++) {
                if (checks[i * samples.length + j] !== +(x < 0 && x >= tips[samples[j]])) rayDifferences++;
            }
            if (
                count !== masks[offset] ||
                count !== 60 - first ||
                masks[offset + 1] !== (first === 0 ? 60 : 0) ||
                count !== masks[offset + 2] ||
                count !== masks[offset + 3]
            )
                throw new Error('Unexpected run across the moving boundary at ' + i);
            maxErrorMinutes = Math.max(maxErrorMinutes, Math.abs(expected - count));
        }
        if (rayDifferences) throw new Error('Ray disagreements: ' + rayDifferences);
        return {
            pixels: size * size,
            minutes: 60,
            rayChecks: size * size * samples.length,
            rayDifferences,
            differences,
            maxErrorMinutes,
        };
    } finally {
        await Promise.all(scenes.map((scene) => scene.dispose()));
    }
}

test('shadow profiler viewport', gpuCase(runWebGpuCases));
