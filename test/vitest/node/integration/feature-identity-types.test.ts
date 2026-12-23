import ts from 'typescript';
import { expect, test } from 'vitest';
import type { FeatureCollection, Point } from 'geojson';
import { applyCollectionChanges, ensureAutkIds, reprojectFeatureCollection, type AutkId } from '@urban-toolkit/autk-core';
import { isVectorFeatureCollection, type AutkDb } from '@urban-toolkit/autk-db';
import type { AutkComputeEngine, ComputeGpgpu, ComputeRender, RenderPipelineParams, RaycastResult } from '@urban-toolkit/autk-compute';
import type { AutkMap } from '@urban-toolkit/autk-map';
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
    plot.setSelection(ids);
    map.setSelection('buildings', plot.selection);
    const point = reprojectFeatureCollection(ensureAutkIds(raw), 'EPSG:4326', 'EPSG:3395').features[0];
    const geometry: Point = point.geometry;
    if (rays.collection) rays.hitById(rays.collection.features[0].autkId, { direction: 1, rank: 2 });
    // @ts-expect-error An observer position is not a session ID.
    rays.hitById(0);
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
