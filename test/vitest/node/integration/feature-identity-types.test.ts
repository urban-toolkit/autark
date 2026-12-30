import ts from 'typescript';
import { expect, test } from 'vitest';
import type { FeatureCollection, Point } from 'geojson';
import { applyCollectionChanges, ensureAutkIds, reprojectFeatureCollection, type AutkId } from '@urban-toolkit/autk-core';
import { isVectorFeatureCollection, type AutkDb } from '@urban-toolkit/autk-db';
import type { AutkComputeEngine, ComputeGpgpu, ComputeRender, RenderPipelineParams, RaycastResult } from '@urban-toolkit/autk-compute';
import { MapEvent, type AutkMap, type TileSelection } from '@urban-toolkit/autk-map';
import type { AutkPlot } from '@urban-toolkit/autk-plot';

// Compile this consumer against the built packages. No database, canvas or GPU is needed.
export async function consumer(
    db: AutkDb, engine: AutkComputeEngine, map: AutkMap, plot: AutkPlot,
    render: ComputeRender, gpgpu: ComputeGpgpu, params: RenderPipelineParams,
    rays: RaycastResult, raw: FeatureCollection<Point>,
) {
    if (isVectorFeatureCollection(raw)) {
        // @ts-expect-error A geometry check cannot validate IDs on arbitrary GeoJSON.
        plot.setSelection([raw.features[0].autkId]);
    }
    const layer = await db.getLayer('buildings');
    // @ts-expect-error The layer may be a compact raster.
    plot.setSelection([layer.features[0].autkId]);
    if (!isVectorFeatureCollection(layer)) return;
    const id: AutkId = layer.features[0].autkId;
    const edited = applyCollectionChanges(layer, [{ op: 'set', id, path: ['height'], value: 8 }]);
    const projected = reprojectFeatureCollection(edited.collection, 'EPSG:4326', 'EPSG:3395');
    const input = { collection: projected, attributes: ['height'], algorithm: 'standardize' };
    const result = await engine.run(input);
    const model = await engine.fit(input);
    const predictions = await model.predict(projected);
    const program = { collection: projected, variableMapping: { h: 'height' }, wgslBody: 'return h;', resultField: 'v' };
    const ids: AutkId[] = [
        projected.features[0].autkId,
        result.collection.features[0].autkId,
        predictions.features[0].autkId,
        (await engine.gpgpuPipeline(program)).features[0].autkId,
        (await gpgpu.run(program)).features[0].autkId,
        (await render.run(params)).features[0].autkId,
        (await engine.renderPipeline(params)).features[0].autkId,
    ];
    const photos = ensureAutkIds<FeatureCollection<null>>({
        type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: {} }],
    });
    const photo = photos.features[0].autkId;
    const request = {
        ...params,
        viewpoints: { collection: photos, samples: [{ autkId: photo, eye: [0, 0, 1], lookAt: [1, 0, 1] }] },
    } satisfies RenderPipelineParams;
    const standalone: FeatureCollection<null> = await render.run(request);
    const viaEngine: FeatureCollection<null> = await engine.renderPipeline(request);
    await engine.workspace(async gpu => {
        const result = await gpu.renderPipeline(request);
        const geometry: null = result.collection.features[0].geometry;
        return geometry;
    });
    const regular: FeatureCollection = await render.run({ ...params, viewpoints: { collection: raw } });
    void [standalone, viaEngine, regular];
    plot.setSelection(ids);
    map.setSelection('buildings', plot.selection);
    map.events.on(MapEvent.CLICK, event => {
        if (event.kind === 'feature') {
            plot.setSelection(event.selection);
            if (event.hit !== null) plot.setSelection([event.hit]);
        } else {
            const snapshot: TileSelection = event.selection;
            if (event.hit) map.setHover('imagery', [event.hit]);
            map.setSelection('temperature', snapshot);
            // @ts-expect-error A tile snapshot cannot identify vector features.
            plot.setSelection(snapshot);
            // @ts-expect-error A tile address cannot identify a vector feature.
            if (event.hit) plot.setSelection([event.hit]);
        }
    });
    const point = reprojectFeatureCollection(ensureAutkIds(raw), 'EPSG:4326', 'EPSG:3395').features[0];
    const geometry: Point = point.geometry;
    if (rays.collection) {
        const observer = rays.collection.features[0].autkId;
        rays.hitById(observer, { direction: 1, rank: 2 });
        rays.sampleById(observer, 1);
        // @ts-expect-error An observer position is not a session ID.
        rays.hitById(0);
        // @ts-expect-error Packed rows are private for point observers.
        rays.hit(0);
    }
    const predecessor: AutkId | null | undefined = result.references?.predecessor.get(id);
    if (predecessor != null) plot.setSelection([predecessor]);
    // @ts-expect-error A derived layer must declare whether it keeps, splits or groups entities.
    await db.deriveLayer({ sourceTableName: 'buildings', outputTableName: 'subset' });
    if (layer.features[0].sourceAutkIds) plot.setSelection([...layer.features[0].sourceAutkIds]);
    // @ts-expect-error A source key or numeric row is not a feature selection.
    map.setSelection('buildings', [0]);
    return geometry;
}

test('public declarations preserve validated session IDs across module boundaries', () => {
    const options: ts.CompilerOptions = {
        strict: true, noEmit: true, skipLibCheck: true, types: ['node', '@webgpu/types'],
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    };
    const host = ts.createCompilerHost(options);
    const program = ts.createProgram([import.meta.filename], options, host);
    expect(ts.formatDiagnostics(ts.getPreEmitDiagnostics(program), host)).toBe('');
});
