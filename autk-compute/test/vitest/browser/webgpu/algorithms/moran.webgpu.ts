import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import '../../../../fixtures/gpu-errors';
import { AutkComputeEngine, type GpuMatrix } from '../../../../../src';
import reference from '../../../../fixtures/moran-reference.json';

function close(actual: unknown, expected: number, tolerance = 1e-6) {
    if (!(Math.abs(Number(actual) - expected) <= tolerance)) throw new Error(`Expected ${expected}, got ${actual}`);
}

async function runWebGpuCases() {
    const { seed, permutations, chain } = reference;
    const engine = new AutkComputeEngine();
    const small = await engine.workspace(async (gpu) => {
        const input = await gpu.upload([1, 2, 3, 4]);
        const weights = {
            offsets: await gpu.upload(new Uint32Array([0, 1, 3, 5, 6])),
            indices: await gpu.upload(new Uint32Array([1, 0, 2, 1, 3, 2])),
            values: await gpu.upload([1, 0.5, 0.5, 0.5, 0.5, 1]),
        };
        const test = async (alternative: string, n = permutations) => {
            const bytes = gpu.readbacks.bytesRead;
            const { metrics } = await gpu.run({
                algorithm: 'moran-i',
                input,
                weights,
                parameters: { seed, permutations: n, alternative },
            });
            close(gpu.readbacks.bytesRead - bytes, 4);
            close((await gpu.read(metrics!.moranI as GpuMatrix))[0], chain.moranI);
            if (!n) {
                if ('pValue' in metrics!) throw new Error('Unexpected permutation inference');
                return 0;
            }
            return (await gpu.read(metrics!.pValue as GpuMatrix))[0];
        };
        await test('greater', 0);
        const p = await test('greater');
        close(p, chain.pValue);
        close(p, reference.exactChainProbability, 0.01);
        close(await test('less'), 1);
        close(await test('two-sided'), chain.pValue);
        close(await test('greater', 1), 0.5);
        return p;
    });
    return { passed: ['moran-permutation-tails-and-transfers'], small };
}

test('moran', gpuCase(runWebGpuCases));
