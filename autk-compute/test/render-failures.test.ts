import type { FeatureCollection } from 'geojson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ComputeRender } from '../src/compute-render';
import type { RenderPipelineParams } from '../src/api';

const collection: FeatureCollection = { type: 'FeatureCollection', features: [{
    type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] },
}] };
const params: RenderPipelineParams = {
    layers: ['a', 'b'].map(id => ({ id, type: 'polygons', collection })),
    viewpoints: { collection: { type: 'FeatureCollection', features: [0, 1].map(x => ({
        type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, 0, 20] },
    })) }, sampling: { pitchDeg: -90 } },
    coordinateOrigin: [0, 0], tileSize: 32, aggregation: { type: 'classes' },
};

type Filter = 'validation' | 'out-of-memory' | 'internal';
function fakeDevice({ failAllocation = 0, failUpload = 0, failRead = false,
    gpuFailure = '' as '' | 'pipeline' | 'texture' | 'submit', filter = 'validation' as Filter } = {}) {
    const resources: { destroy: ReturnType<typeof vi.fn> }[] = [];
    const scopes: { filter: Filter; error: { message: string } | null }[] = [];
    const uncaptured: string[] = [];
    let allocations = 0;
    let uploads = 0;
    let reported = false;
    const report = (message: string) => {
        const scope = [...scopes].reverse().find(s => s.filter === filter);
        if (scope) scope.error ??= { message };
        else uncaptured.push(message);
    };
    const failGpu = (operation: string) => {
        if (operation !== gpuFailure || reported) return false;
        reported = true;
        report(`injected ${operation} failure`);
        return true;
    };
    const allocate = () => {
        if (++allocations === failAllocation) throw new Error('injected allocation failure');
        const resource = { destroy: vi.fn() };
        resources.push(resource);
        return resource;
    };
    const drawn = { setViewport: vi.fn(), drawIndexed: vi.fn(), dispatchWorkgroups: vi.fn() };
    const pass = () => ({
        setPipeline: (pipeline: { invalid?: boolean }) => { if (pipeline.invalid) report('invalid cached pipeline'); },
        setScissorRect: vi.fn(), setBindGroup: vi.fn(), setVertexBuffer: vi.fn(),
        setIndexBuffer: vi.fn(), end: vi.fn(), ...drawn,
    });
    const beginRenderPass = vi.fn((_descriptor: { colorAttachments: { loadOp: string }[] }) => pass());
    return {
        resources, scopes, uncaptured, beginRenderPass, ...drawn,
        limits: { maxTextureDimension2D: 32, maxBufferSize: 65536, maxStorageBufferBindingSize: 65536,
            maxComputeWorkgroupsPerDimension: 65535, minUniformBufferOffsetAlignment: 256 },
        pushErrorScope: vi.fn((filter: Filter) => { scopes.push({ filter, error: null }); }),
        popErrorScope: vi.fn(async () => {
            const scope = scopes.pop();
            if (!scope) throw new Error('no scope to pop');
            return scope.error;
        }),
        createBuffer: ({ size }: { size: number }) => ({ ...allocate(),
            mapAsync: vi.fn(async () => { if (failRead) throw new Error('injected read failure'); }),
            getMappedRange: () => new ArrayBuffer(size), unmap: vi.fn(),
        }),
        createTexture: () => { const texture = { ...allocate(), createView: () => ({}) }; failGpu('texture'); return texture; },
        createShaderModule: () => ({}),
        createRenderPipeline: vi.fn(() => ({ invalid: failGpu('pipeline') })),
        createComputePipeline: () => ({}),
        createBindGroupLayout: () => ({}), createPipelineLayout: () => ({}), createBindGroup: () => ({}),
        createCommandEncoder: () => ({ beginRenderPass, beginComputePass: pass, copyBufferToBuffer: vi.fn(), finish: () => ({}) }),
        queue: {
            writeBuffer: () => { if (++uploads === failUpload) throw new Error('injected upload failure'); },
            submit: vi.fn(() => { failGpu('submit'); }),
            onSubmittedWorkDone: vi.fn(async () => {}),
        },
    };
}

beforeEach(() => {
    vi.stubGlobal('GPUBufferUsage', { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128 });
    vi.stubGlobal('GPUTextureUsage', { RENDER_ATTACHMENT: 1, TEXTURE_BINDING: 2 });
    vi.stubGlobal('GPUShaderStage', { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 });
    vi.stubGlobal('GPUMapMode', { READ: 1 });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe.each(['objects', 'classes'] as const)('%s render failure cleanup', type => {
    it.each(Array.from({ length: 22 }, (_, i) => i + 1))('destroys every acquired resource when allocation %i throws', async failAllocation => {
        const device = fakeDevice({ failAllocation });
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await expect(render.run({ ...params, aggregation: { type } })).rejects.toThrow('injected allocation failure');
        expect(device.resources).toHaveLength(failAllocation - 1);
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
        expect(device.scopes).toEqual([]);
    });

    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('destroys every acquired resource when upload %i throws', async failUpload => {
        const device = fakeDevice({ failUpload });
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await expect(render.run({ ...params, aggregation: { type } })).rejects.toThrow('injected upload failure');
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
        expect(device.scopes).toEqual([]);
    });

    it('destroys all resources after success across two layers and two batches', async () => {
        const device = fakeDevice();
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await render.run({ ...params, aggregation: { type } });
        expect(device.resources).toHaveLength(22);
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
        expect(device.scopes).toEqual([]);
    });

    it('cleans up after a readback rejection', async () => {
        const device = fakeDevice({ failRead: true });
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await expect(render.run({ ...params, aggregation: { type } })).rejects.toThrow('injected read failure');
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
        expect(device.scopes).toEqual([]);
    });
});

describe('render submission size', () => {
    /** Five samples of one batch, over a scene of so many triangles. */
    function fiveSamples(triangles: number, device = fakeDevice()) {
        device.limits.maxTextureDimension2D = 8192;
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        vi.spyOn(render as any, 'uploadMergedLayerToGpu').mockImplementation((_device, mesh: any) =>
            mesh.layerIndex ? [] : [{ indexCount: triangles * 3 }]);
        return { device, run: () => render.run({ ...params, viewpoints: { ...params.viewpoints, collection: {
            type: 'FeatureCollection', features: [0, 1, 2, 3, 4].map(x => ({
                type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [x, 0, 20] },
            })),
        } } }) };
    }

    it.each([[1, 1], [20_000_000, 1], [33_333_334, 3], [100_000_001, 5]])('draws samples of %i triangles in %i submissions, each sample in its own tile', async (triangles, submissions) => {
        const { device, run } = fiveSamples(triangles);
        await run();
        expect(device.queue.submit).toHaveBeenCalledTimes(submissions);
        expect(device.queue.onSubmittedWorkDone).toHaveBeenCalledTimes(submissions - 1);
        expect(device.drawIndexed).toHaveBeenCalledTimes(5);
        // A tile's place in the texture decides which pixels an edge takes, so it is the same whatever the submissions.
        expect(device.setViewport.mock.calls).toEqual([[0, 0], [32, 0], [64, 0], [0, 32], [32, 32]].map(([x, y]) => [x, y, 32, 32, 0, 1]));
        expect(device.beginRenderPass.mock.calls.map(([{ colorAttachments }]) => colorAttachments[0].loadOp))
            .toEqual(['clear', ...Array(submissions - 1).fill('load')]);
        expect(device.dispatchWorkgroups.mock.calls).toEqual([[4, 4, 5]]);
    });

    it('stays within the draws that WebGPU allows a pass, and draws at least one sample', () => {
        const samples = (...triangles: number[]) =>
            new ComputeRender()['samplesPerSubmission'](triangles.map(count => ({ indexCount: count * 3 }) as any));
        expect(samples(...Array(4000).fill(1))).toBe(12_500);
        expect(samples(100_000_001)).toBe(1);
        expect(samples()).toBe(Infinity);
    });

    it('stops at a submission that fails, and destroys every resource', async () => {
        const { device, run } = fiveSamples(100_000_001, fakeDevice({ gpuFailure: 'submit' }));
        device.queue.submit.mockImplementationOnce(() => {});
        await expect(run()).rejects.toThrow('ComputeRender: GPU validation error: injected submit failure');
        expect(device.queue.submit).toHaveBeenCalledTimes(2);
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
        expect(device.scopes).toEqual([]);
    });
});

describe('render GPU error propagation', () => {
    it.each([
        ['pipeline', 'validation'], ['pipeline', 'internal'], ['texture', 'out-of-memory'], ['submit', 'validation'],
    ] as const)('rejects %s %s errors instead of returning zero metrics', async (gpuFailure, filter) => {
        const device = fakeDevice({ gpuFailure, filter });
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await expect(render.run(params)).rejects.toThrow(`ComputeRender: GPU ${filter} error: injected ${gpuFailure} failure`);
        expect(device.uncaptured).toEqual([]);
        expect(device.scopes).toEqual([]);
        for (const resource of device.resources) expect(resource.destroy).toHaveBeenCalledTimes(1);
    });

    it('does not retain a GPU-rejected pipeline for the next run', async () => {
        const device = fakeDevice({ gpuFailure: 'pipeline' });
        const render = new ComputeRender();
        vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        await expect(render.run(params)).rejects.toThrow(/GPU validation error/);
        await expect(render.run(params)).resolves.toMatchObject({ type: 'FeatureCollection' });
        expect(device.createRenderPipeline).toHaveBeenCalledTimes(2);
        expect(device.uncaptured).toEqual([]);
    });

    it('isolates error scopes for concurrent runs on the shared device', async () => {
        const device = fakeDevice({ gpuFailure: 'submit' });
        const a = new ComputeRender();
        const b = new ComputeRender();
        for (const render of [a, b]) vi.spyOn(render as any, 'getDevice').mockResolvedValue(device);
        const outcomes = await Promise.allSettled([a.run(params), b.run(params)]);
        expect(outcomes[0].status).toBe('rejected');
        expect(outcomes[1].status).toBe('fulfilled');
        expect(device.uncaptured).toEqual([]);
        expect(device.scopes).toEqual([]);
    });

    it('awaits all scope results before propagating a synchronous exception', async () => {
        const device = fakeDevice();
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        device.popErrorScope.mockImplementation(() => {
            device.scopes.pop();
            return gate.then(() => null);
        });
        const render = new ComputeRender();
        let settled = false;
        const promise = render['submitInErrorScopes'](device as unknown as GPUDevice, 'test', () => { throw new Error('work failed'); });
        void promise.then(() => { settled = true; }, () => { settled = true; });
        await Promise.resolve();
        expect(settled).toBe(false);
        expect(device.scopes).toEqual([]);
        release();
        await expect(promise).rejects.toThrow('work failed');
    });
});
