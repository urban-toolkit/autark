import type { Geometry } from 'geojson';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
    AutkComputeEngine,
    ComputeGpgpu,
    ComputeRaycast,
    ComputeRender,
    GpuWorkspace,
    listAlgorithms,
    registerAlgorithm,
    registeredAlgorithm,
    unregisterAlgorithm,
    type FieldProgram,
    type GpuFieldProgram,
    type GpuFields,
    type FieldSchema,
    type GpuFieldResult,
    type PreparedRayScene,
    type RaycastPipelineParams,
    type RaycastResult,
    type RenderPipelineParams,
    type RenderViewpoints,
    type PixelRenderParams,
    type PixelOutput,
    type GpuRenderPixels,
    type GpuRenderResult,
} from '../../../../src';

afterEach(() => vi.restoreAllMocks());

const mesh = { positions: new Float32Array([-1, -1, 1, 1, -1, 1, 0, 1, 1]) };
const options = {
    origins: new Float32Array([0, 0, 0]),
    sampling: { type: 'direction', direction: [0, 0, 1] },
    query: { type: 'closest' },
    minDistance: 0.1,
    maxDistance: 2,
    wgslBody: 'return hit.distance;',
} as const;

function mockScene() {
    const scene: PreparedRayScene = {
        run: vi.fn(),
        runGpu: vi.fn(),
        scatter: vi.fn(),
        dispose: vi.fn().mockResolvedValue(undefined),
    };
    const prepare = vi.spyOn(ComputeRaycast.prototype, 'prepare').mockResolvedValue(scene);
    return { prepare, scene };
}

describe('AutkComputeEngine', () => {
    it('lists shared definitions in registration order without exposing the registry to mutation', () => {
        const engine = new AutkComputeEngine();
        const before = engine.listAlgorithms();
        const name = 'test-list-algorithms';
        registerAlgorithm({
            name,
            async execute({ input }) {
                return { output: input };
            },
        });
        try {
            const snapshot = engine.listAlgorithms();
            expect(snapshot).toEqual([...before, registeredAlgorithm(name)]);
            expect(snapshot).toEqual(listAlgorithms());
            expect(snapshot.pop()).toBe(registeredAlgorithm(name));
            expect(new AutkComputeEngine().listAlgorithms()).toHaveLength(before.length + 1);
        } finally {
            unregisterAlgorithm(name);
        }
        expect(engine.listAlgorithms()).toEqual(before);
    });

    it('matches the standalone signatures, including generic results and overloads', () => {
        // This file also runs through tsc. Parameters alone would miss the aggregate overload.
        expectTypeOf<AutkComputeEngine['listAlgorithms']>().toEqualTypeOf<typeof listAlgorithms>();
        expectTypeOf<AutkComputeEngine['gpgpuPipeline']>().toEqualTypeOf<ComputeGpgpu['run']>();
        expectTypeOf<AutkComputeEngine['reduceRuns']>().toEqualTypeOf<ComputeGpgpu['reduceRuns']>();
        expectTypeOf<AutkComputeEngine['renderPipeline']>().toEqualTypeOf<ComputeRender['run']>();
        expectTypeOf<AutkComputeEngine['prepareRender']>().toEqualTypeOf<ComputeRender['prepare']>();
        expectTypeOf<AutkComputeEngine['prepareRaycast']>().toEqualTypeOf<ComputeRaycast['prepare']>();
        expectTypeOf<AutkComputeEngine['workspace']>().toEqualTypeOf<typeof GpuWorkspace.run>();

        // Both entry points support the same overloads, with a leading workspace on runGpu.
        type DeviceProgram<Prefix extends [] | [GpuWorkspace]> = {
            <const S extends FieldSchema>(...args: [...Prefix, GpuFieldProgram<S>]): Promise<{ outputs: GpuFields }>;
            <const S extends FieldSchema, G extends Geometry | null>(
                ...args: [...Prefix, FieldProgram<S, G>]
            ): Promise<GpuFieldResult<G>>;
            (...args: [...Prefix, Parameters<ComputeGpgpu['runGpu']>[1]]): ReturnType<ComputeGpgpu['runGpu']>;
        };
        expectTypeOf<ComputeGpgpu['runGpu']>().toEqualTypeOf<DeviceProgram<[GpuWorkspace]>>();
        expectTypeOf<GpuWorkspace['gpgpuPipeline']>().toEqualTypeOf<DeviceProgram<[]>>();
        type DeviceRender<Prefix extends [] | [GpuWorkspace]> = {
            <const O extends PixelOutput>(...args: [...Prefix, PixelRenderParams<O>]): Promise<GpuRenderPixels<O>>;
            <V extends RenderViewpoints>(...args: [...Prefix, RenderPipelineParams<V>]): Promise<GpuRenderResult<V>>;
        };
        expectTypeOf<GpuWorkspace['renderPipeline']>().toEqualTypeOf<DeviceRender<[]>>();
        expectTypeOf<ComputeRender['runGpu']>().toEqualTypeOf<DeviceRender<[GpuWorkspace]>>();
        expectTypeOf<Parameters<ComputeRender['runGpu']>[1]>().toEqualTypeOf<Parameters<ComputeRender['run']>[0]>();

        type Scene = Parameters<ComputeRaycast['prepare']>[0];
        type Query = Parameters<PreparedRayScene['run']>[0];
        // Every scene option must be split out before the remaining options reach scene.run.
        expectTypeOf<keyof Scene>().toEqualTypeOf<'mesh' | 'layers' | 'coordinateOrigin'>();
        expectTypeOf<keyof Scene & keyof Query>().toBeNever();
        expectTypeOf<Parameters<AutkComputeEngine['raycastPipeline']>[0]>().toEqualTypeOf<RaycastPipelineParams>();
        expectTypeOf<RaycastPipelineParams>().toExtend<Scene & Query>();
        type Observer = RaycastResult<Exclude<Query['origins'], Float32Array>>;
        expectTypeOf<Observer>().not.toHaveProperty('hit');
        expectTypeOf<Observer>().not.toHaveProperty('counts');
        expectTypeOf<RaycastResult<Float32Array>>().not.toHaveProperty('hitById');
    });

    it('forwards feature and aggregate options unchanged to ComputeGpgpu.run', async () => {
        const engine = new AutkComputeEngine();
        const collection = { type: 'FeatureCollection' as const, features: [] };
        const run = vi.spyOn(ComputeGpgpu.prototype, 'run').mockResolvedValue(collection);
        const feature = {
            collection,
            variableMapping: { value: 'properties.value' },
            uniforms: { scale: 2 },
            wgslBody: 'return value * scale;',
            resultField: 'scaled',
        };
        const aggregate = { ...feature, scope: { type: 'collection' as const }, reduction: 'sum' as const };
        expect(await engine.gpgpuPipeline(feature)).toBe(collection);
        expect(await engine.gpgpuPipeline(aggregate)).toBe(collection);
        expect(run.mock.calls[0][0]).toBe(feature);
        expect(run.mock.calls[1][0]).toBe(aggregate);
    });

    it('forwards render and scene inputs unchanged and propagates failures', async () => {
        const engine = new AutkComputeEngine();
        const failure = new Error('GPU unavailable');
        const run = vi.spyOn(ComputeRender.prototype, 'run').mockRejectedValue(failure);
        const prepare = vi.spyOn(ComputeRender.prototype, 'prepare').mockRejectedValue(failure);
        const params: RenderPipelineParams = {
            layers: [],
            viewpoints: { collection: { type: 'FeatureCollection', features: [] } },
            aggregation: { type: 'classes' },
            tileSize: 32,
        };
        const input = { mesh };
        await expect(engine.renderPipeline(params)).rejects.toBe(failure);
        await expect(engine.prepareRender(input)).rejects.toBe(failure);
        const pixels = { ...input, mode: 'pixels' as const };
        await expect(engine.prepareRender(pixels)).rejects.toBe(failure);
        const view = { mesh, camera: [], width: 4, height: 3, output: ['depth'] as const };
        const result = engine.renderPipeline(view);
        expectTypeOf(result).resolves.toHaveProperty('depth').toEqualTypeOf<Float32Array>();
        expectTypeOf(result).resolves.not.toHaveProperty('normal');
        await expect(result).rejects.toBe(failure);
        expect(run.mock.calls[1][0]).toBe(view);
        expect(run.mock.calls[0][0]).toBe(params);
        expect(prepare.mock.calls[0][0]).toBe(input);
        expect(prepare.mock.calls[1][0]).toBe(pixels);
    });

    it('awaits a one-shot query and scene cleanup before returning its result', async () => {
        const { prepare, scene } = mockScene();
        const result = {
            counts: new Uint32Array([1]),
            blockedCounts: new Uint32Array([1]),
            truncated: new Uint8Array(1),
            values: new Float32Array([1]),
            hit: () => undefined,
        };
        const events: string[] = [];
        vi.mocked(scene.run).mockImplementation(async () => {
            await Promise.resolve();
            events.push('ran');
            return result;
        });
        vi.mocked(scene.dispose).mockImplementation(async () => {
            events.push('disposing');
            await Promise.resolve();
            events.push('disposed');
        });
        const params: RaycastPipelineParams = { mesh, coordinateOrigin: [10, 20], ...options };
        expect(await new AutkComputeEngine().raycastPipeline(params)).toBe(result);
        expect(prepare).toHaveBeenCalledWith({ mesh, coordinateOrigin: [10, 20] });
        expect(scene.run).toHaveBeenCalledWith(options);
        expect(events).toEqual(['ran', 'disposing', 'disposed']);
    });

    it('releases a temporary scene when a query rejects', async () => {
        const { scene } = mockScene();
        const failure = new Error('query rejected');
        vi.mocked(scene.run).mockRejectedValue(failure);
        await expect(new AutkComputeEngine().raycastPipeline({ mesh, ...options })).rejects.toBe(failure);
        expect(scene.dispose).toHaveBeenCalledTimes(1);
    });

    it('skips preparation on early cancellation and cleans up if canceled while preparing', async () => {
        const { prepare, scene } = mockScene();
        const engine = new AutkComputeEngine();
        const early = AbortSignal.abort();
        await expect(engine.raycastPipeline({ mesh, ...options, signal: early })).rejects.toBe(early.reason);
        expect(prepare).not.toHaveBeenCalled();
        const controller = new AbortController();
        prepare.mockImplementationOnce(async () => {
            controller.abort();
            return scene;
        });
        const { signal } = controller;
        await expect(engine.raycastPipeline({ mesh, ...options, signal })).rejects.toBe(signal.reason);
        expect(scene.run).not.toHaveBeenCalled();
        expect(scene.dispose).toHaveBeenCalledTimes(1);
    });

    it('accepts exactly one geometry source, including from JavaScript callers', async () => {
        const { prepare } = mockScene();
        for (const params of [options, { mesh, layers: [], ...options }]) {
            await expect(new AutkComputeEngine().raycastPipeline(params as RaycastPipelineParams)).rejects.toThrow(
                /exactly one/,
            );
        }
        expect(prepare).not.toHaveBeenCalled();
    });

    it('leaves prepared scenes under caller control', async () => {
        const { prepare, scene } = mockScene();
        const input = { mesh };
        const prepared = await new AutkComputeEngine().prepareRaycast(input);
        expect(prepare.mock.calls[0][0]).toBe(input);
        expect(prepared).toBe(scene);
        expect(scene.dispose).not.toHaveBeenCalled();
        await prepared.dispose();
        expect(scene.dispose).toHaveBeenCalledTimes(1);
    });

    it('passes the workspace callback, mask sequence and signal to the standalone methods', async () => {
        const engine = new AutkComputeEngine();
        const signal = new AbortController().signal;
        const callback = async () => 42;
        const workspace = vi.spyOn(GpuWorkspace, 'run').mockResolvedValue(42);
        const masks = [new Uint8Array([1])];
        const order = [0, -1, 0];
        const summary = { count: new Uint32Array([2]), longestRun: new Uint32Array([1]) };
        const reduce = vi.spyOn(ComputeGpgpu.prototype, 'reduceRuns').mockResolvedValue(summary);
        expect(await engine.workspace(callback, signal)).toBe(42);
        expect(workspace).toHaveBeenCalledWith(callback, signal);
        expect(await engine.reduceRuns(masks, order, signal)).toBe(summary);
        expect(reduce).toHaveBeenCalledWith(masks, order, signal);
    });

    it('passes cancellation to the workspace and byte mask operations', async () => {
        const engine = new AutkComputeEngine();
        const signal = AbortSignal.abort();
        const callback = vi.fn();
        await expect(engine.workspace(callback, signal)).rejects.toBe(signal.reason);
        expect(callback).not.toHaveBeenCalled();
        await expect(engine.reduceRuns([new Uint8Array([1])], [0], signal)).rejects.toBe(signal.reason);
    });
});
