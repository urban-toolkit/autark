import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComputeRender, type RenderLayer } from '../../../../../../src';
import type { Geometry } from 'geojson';

afterEach(() => vi.restoreAllMocks());

describe('render layer inference and validation', () => {
    const line: Geometry = { type: 'LineString', coordinates: [[0, 0], [20, 0]] };
    const point: Geometry = { type: 'Point', coordinates: [0, 0] };
    const polygon: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] };
    function source(...geometries: (Geometry | null)[]): RenderLayer['collection'] {
        return { type: 'FeatureCollection', features: geometries.map((geometry, i) => ({ type: 'Feature', autkId: 80 + i, geometry, properties: {} })) };
    }

    it('infers nested geometry and preserves the session ID after nulls', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        for (const [geometry, family] of [[polygon, 'polygons'], [line, 'polylines']] as const) {
            const collection = source(null, { type: 'GeometryCollection', geometries: [geometry] });
            const layer = new ComputeRender()['triangulateLayer']({ id: 'nested', collection }, [0, 0], 0)!;
            expect(layer.layer.type).toBe(family);
            expect(layer.components!.map(c => c.autkId)).toEqual([81]);
        }
    });

    it('filters mixed features under explicit roles and diagnoses skipped rows', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const layer = new ComputeRender()['triangulateLayer']({
            id: 'mixed', type: 'roads', collection: source(point, line),
        }, [0, 0], 0)!;
        expect(layer.layer.type).toBe('roads');
        expect(layer.components!.map(g => g.autkId)).toEqual([81]);
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/autkId 80.*Point/));
    });

    it.each<[RenderLayer['type'], RenderLayer['collection'], RegExp]>([
        [undefined, source(line, point), /mixed geometry families/],
        [undefined, source(), /empty or geometry-less/],
        [undefined, source(null), /empty or geometry-less/],
        [undefined, source(point), /unsupported layer type "points"/],
        ['tiles', source(polygon), /unsupported layer type "tiles"/],
        ['raster', source(polygon), /unsupported layer type "raster"/],
        ['roads', source(point), /empty roads mesh/],
        ['water', source(), /empty water mesh/],
        ['buildings', source(polygon), /valid building heights/],
        ['polygons', source({ type: 'Polygon', coordinates: [] }), /empty polygons mesh/],
        [undefined, source({ type: 'Polygon', coordinates: [[[0, 0], [1, 0], [2, 0], [0, 0]]] }), /empty polygons mesh/],
        [undefined, source({ type: 'LineString', coordinates: [[1, 1], [1, 1]] }), /empty polylines mesh/],
    ])('rejects invalid scene layers before GPU work (%s, %#)', async (type, collection, reason) => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const render = new ComputeRender();
        const device = vi.spyOn(render as any, 'getDevice');
        const bad = { id: 'offending-layer', type, collection };
        for (const features of [[], [{ type: 'Feature' as const, properties: {}, geometry: point }]]) {
            const result = render.run({
                layers: [{ id: 'valid', collection: source(polygon) }, bad],
                viewpoints: { collection: { type: 'FeatureCollection', features } },
                aggregation: { type: 'classes' },
            });
            await expect(result).rejects.toThrow(reason);
            await expect(result).rejects.toThrow(/offending-layer/);
        }
        expect(device).not.toHaveBeenCalled();
    });

    it('names classes by countAs or type and checks them before GPU work', async () => {
        const render = new ComputeRender();
        const device = vi.spyOn(render as any, 'getDevice');
        // A viewpoint without geometry takes no samples, so it reports the classes without a device.
        const classes = async (...names: (string | undefined)[]) => {
            const result = await render.run({
                layers: names.map((countAs, i) => ({ id: 'layer-' + i, type: 'polygons', countAs, collection: source(polygon) })),
                viewpoints: { collection: source(null), samples: [] },
                aggregation: { type: 'classes', includeBackground: true, backgroundLayerType: 'sky' },
            });
            return Object.keys(result.features[0].properties!.compute.render.classes);
        };
        expect(await classes('tree', undefined, 'tree', 'polygons')).toEqual(['tree', 'polygons', 'sky']);
        expect(await classes('__proto__', 'constructor')).toEqual(['__proto__', 'constructor', 'sky']);
        await expect(classes('tree', 'sky')).rejects.toThrow(/backgroundLayerType "sky" must not match a rendered layer countAs/);
        const many = Array.from({ length: 255 }, (_, i) => 'class-' + i);
        expect(await classes(...many.slice(1))).toHaveLength(255);
        await expect(classes(...many)).rejects.toThrow(/at most 255 classes, including the background.*same countAs/);
        expect(device).not.toHaveBeenCalled();
    });
});
