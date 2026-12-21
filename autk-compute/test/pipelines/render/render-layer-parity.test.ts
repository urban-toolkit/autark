import type { FeatureCollection, Geometry } from 'geojson';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PolylineBuilder, TriangulatorPolylines } from '@urban-toolkit/autk-core';
import { AutkMap } from '../../../../autk-map/src/map';
import type { LayerData, LayerRenderInfo } from '../../../../autk-map/src/types-layers';
import { ComputeRender } from '../../../src/pipelines/render/render';
import type { RenderLayer } from '../../../src/pipelines/types';

afterEach(() => vi.restoreAllMocks());

/** Exercises the map's real collection loader without allocating a canvas or GPU. */
function prepareBoth(collection: FeatureCollection<Geometry | null>, type?: RenderLayer['type']) {
    const map = Object.create(AutkMap.prototype) as any;
    map._layerManager = { origin: [0, 0], hasOrigin: true };
    map._ui = { refreshLayerList: vi.fn() };
    map.defaultColorMap = vi.fn(() => ({}));
    map.createLayer = vi.fn();
    map.loadCollection('layer', { collection, type });
    const compute = new ComputeRender()['triangulateLayer']({ id: 'layer', type, collection }, [0, 0], 0)!;
    const data = map.createLayer.mock.calls[0][2] as LayerData;
    if (compute.lines) {
        expect(compute.geometries).toEqual(data.geometry);
        expect(compute.lines.attributes).toEqual(data.polylineAttributes);
        expect(compute.lines.components).toEqual(data.components);
    }
    return {
        family: map.createLayer.mock.calls[0][0].typeLayer,
        style: map.createLayer.mock.calls[0][1] as LayerRenderInfo,
        data,
        compute,
    };
}

describe('render layer inference and validation', () => {
    const line: Geometry = { type: 'LineString', coordinates: [[0, 0], [20, 0]] };
    const point: Geometry = { type: 'Point', coordinates: [0, 0] };
    const polygon: Geometry = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [0, 10], [0, 0]]] };
    function source(...geometries: (Geometry | null)[]): RenderLayer['collection'] {
        return { type: 'FeatureCollection', features: geometries.map(geometry => ({ type: 'Feature', geometry, properties: {} })) };
    }

    it('infers nested geometry for both renderers and preserves null offsets', () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        for (const geometry of [polygon, line]) {
            const input = source(null, { type: 'GeometryCollection', geometries: [geometry] });
            const { family, compute, data } = prepareBoth(input);
            expect(compute.layer.type).toBe(family);
            expect(compute.components![0].featureIndex).toBe(1);
            expect(data.components[0].featureIndex).toBe(1);
        }
    });

    it('filters mixed features under explicit roles and diagnoses skipped rows', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { data, compute } = prepareBoth(source(point, line), 'roads');
        expect(compute.layer.type).toBe('roads');
        expect(data.components.map(g => g.featureIndex)).toEqual([1]);
        expect(compute.components!.map(g => g.featureIndex)).toEqual([1]);
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/feature 0.*Point/));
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
});

describe('map and compute default geometry agreement', () => {
    // The public CPU buffer utility remains available for standalone mesh consumers.
    function buffered(collection: FeatureCollection) {
        return TriangulatorPolylines.buildMesh(collection, [0, 0], TriangulatorPolylines.resolveRoadHalfWidth, 'layer', 'roads')[0];
    }
    it.each(['polygons', 'surface', 'water', 'parks'] as const)('uses identical %s fill geometry', type => {
        const { data, compute } = prepareBoth({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [12, 5], [10, 10], [0, 10], [0, 0]]] } },
        ] }, type);
        expect(compute.geometries).toEqual(data.geometry);
        expect(compute.geometries.length).toBeGreaterThan(0);
    });

    it('preserves nested polygon holes in fills and borders', () => {
        const { data, compute } = prepareBoth({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection', geometries: [
                { type: 'GeometryCollection', geometries: [{ type: 'Polygon', coordinates: [
                    [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]],
                    [[5, 5], [5, 10], [10, 10], [10, 5], [5, 5]],
                ] }] },
            ] } },
        ] }, 'polygons');
        expect(data.geometry[0].indices).toHaveLength(24);
        expect(data.border?.length).toBeGreaterThan(0);
        expect(compute.geometries).toEqual(data.geometry);
    });

    it.each(['roads', 'polylines'] as const)('keeps original owners of nested %s after collapsed paths', type => {
        const input: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[1e8, 0], [1e8 + 1, 0]] } },
            { type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection', geometries: [
                { type: 'GeometryCollection', geometries: [{ type: 'MultiLineString', coordinates: [
                    [[0, 0], [100, 0]], [[0, 10], [100, 10]], [[0, 0], [0, 0]],
                ] }] },
            ] } },
        ] };
        for (const owner of [1, 0]) {
            const { data, compute } = prepareBoth(input, type);
            expect(data.components.map(c => c.featureIndex)).toEqual([owner]);
            expect(compute.geometries[0].indices).toHaveLength(12);
            const legacy = PolylineBuilder.build(input, [0, 0], 'layer', type);
            expect(legacy.geometry.map(c => c.featureIndex)).toEqual([owner, owner]);
            input.features.reverse();
        }
    });

    it.each([false, true])('fills split road bends with separate width and ownership (reversed: %s)', reverse => {
        const paths = [[[-20, 0], [0, 0]], [[0, 0], [0, 20]]];
        const collection: FeatureCollection = { type: 'FeatureCollection', features: paths.map((coordinates, i) => ({
            type: 'Feature', properties: { highway: i ? 'primary' : 'residential' },
            geometry: { type: 'LineString', coordinates: reverse ? coordinates.reverse() : coordinates },
        })) };
        const { data, compute } = prepareBoth(collection, 'roads');
        expect(data.components.map(c => c.nTriangles * 3)).toEqual([12, 12]);
        expect(compute.lines?.widths).toEqual(new Float32Array([7, 12]));
        for (const [index, mesh] of buffered(collection).entries()) {
            expect(mesh.featureIndex).toBe(index);
            expect(mesh.indices).toHaveLength(12);
            const [center, edge, tip] = mesh.indices!.slice(-3);
            const xy = (i: number) => Array.from(mesh.position.slice(i * 2, i * 2 + 2));
            expect(xy(center)).toEqual([0, 0]);
            expect(xy(edge)).toEqual(index ? [6, 0] : [0, -3.5]);
            const radius = (index ? 6 : 3.5) / Math.SQRT2;
            expect(xy(tip)[0]).toBeCloseTo(radius);
            expect(xy(tip)[1]).toBeCloseTo(-radius);
        }
        const lines = prepareBoth(collection, 'polylines');
        expect(lines.data.components.map(c => c.nTriangles * 3)).toEqual([6, 6]);
    });

    it('trims overlaps and fills the exposed sector of a junction and leaves dead ends alone', () => {
        const source: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: {}, geometry: { type: 'GeometryCollection', geometries: [
                { type: 'MultiLineString', coordinates: [
                    [[0, 0], [10, 0]], [[0, 0], [5, 5]], [[0, 0], [0, 10]],
                ] },
            ] } },
            { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[20, 0], [30, 10]] } },
        ] };
        const { data, compute } = prepareBoth(source, 'roads');
        expect(data.components.map(c => c.nTriangles * 3)).toEqual([33, 6]);
        expect(compute.components!.map(c => c.featureIndex)).toEqual([0, 1]);
        const paths = PolylineBuilder.build(source, [0, 0], 'layer', 'roads').geometry;
        expect(paths.map(c => c.indices?.length)).toEqual([12, 9, 12, 6]);
        expect(paths.map(c => c.featureIndex)).toEqual([0, 0, 0, 1]);
        source.features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [-5, -5]] } });
        const covered = prepareBoth(source, 'roads');
        expect(covered.data.components.map(c => c.nTriangles * 3)).toEqual([27, 6, 9]);
        expect(covered.compute.components!.map(c => c.featureIndex)).toEqual([0, 1, 2]);
    });

    it.each([false, true])('partitions a shared crossing by road width regardless of order (reversed: %s)', reverse => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { highway: 'primary' }, geometry: {
                type: 'LineString', coordinates: [[-20, 0], [0, 0], [20, 0]],
            } },
            { type: 'Feature', properties: { highway: 'residential' }, geometry: {
                type: 'LineString', coordinates: [[0, 20], [0, 0], [0, -20]],
            } },
        ] };
        if (reverse) collection.features.reverse();
        const { data, compute } = prepareBoth(collection, 'roads');
        expect(data.components.map(c => c.featureIndex)).toEqual([0, 1]);
        expect(compute.components!.map(c => c.nTriangles)).toEqual([6, 6]);
        const paths = PolylineBuilder.build(collection, [0, 0], 'layer', 'roads').geometry;
        expect(paths.map(c => c.featureIndex)).toEqual([0, 0, 1, 1]);
        for (const mesh of buffered(collection)) {
            const corners = Array.from(mesh.indices!.slice(-3), index =>
                Array.from(mesh.position.slice(index * 2, index * 2 + 2), Math.abs));
            expect(corners).toEqual([[0, 0], [3.5, 6], [3.5, 6]]);
        }
    });

    it('ends a narrow road at the wider flat cap when offset edges intersect behind it', () => {
        const collection: FeatureCollection = { type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { highway: 'trunk' }, geometry: {
                type: 'LineString', coordinates: [[0, 0], [20, 0]],
            } },
            { type: 'Feature', properties: { highway: 'service' }, geometry: {
                type: 'LineString', coordinates: [[0, 0], [-20, 10]],
            } },
        ] };
        const { compute } = prepareBoth(collection, 'roads');
        const firstNode = compute.lines!.components[0].nPoints / 5;
        expect(compute.lines!.attributes[8 * firstNode + 5]).toBeCloseTo(0.5);
        const narrow = buffered(collection)[1];
        // The narrow road's right edge meets the trunk's x = 0 cap.
        expect(narrow.position[6]).toBeCloseTo(0);
        expect(narrow.position[7]).toBeCloseTo(2.5 * Math.sqrt(1.25));
    });

    it('uses the same per-feature OSM road widths, including normalized and unknown highway tags', () => {
        const tags = ['motorway', 'residential', 'unknown', undefined, ['trunk'], 'primary;secondary'];
        const collection: FeatureCollection = { type: 'FeatureCollection', features: tags.map((highway, i) => ({
            type: 'Feature', id: `road-${i}`, properties: { highway },
            geometry: { type: 'LineString', coordinates: [[0, i * 100], [100, i * 100]] },
        })) };
        const { style, data, compute } = prepareBoth(collection, 'roads');
        expect(style.polylinesWidthByComponent).toEqual(new Float32Array([20, 7, 7, 7, 16, 12]));
        expect(data.polylineAttributes!.length).toBeGreaterThan(0);
        expect(compute.lines?.widths).toEqual(style.polylinesWidthByComponent);
    });

    it('uses the map default polyline width rather than the legacy triangulator offset', () => {
        // A render request must not depend on mutable legacy triangulator defaults.
        const offset = TriangulatorPolylines.offset;
        try {
            TriangulatorPolylines.offset = 99;
            const { style, compute } = prepareBoth({ type: 'FeatureCollection', features: [
                { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [100, 0]] } },
            ] }, 'polylines');
            expect(style.polylinesWidth).toBe(12);
            expect(compute.lines?.widths[0]).toBe(style.polylinesWidth);
        } finally {
            TriangulatorPolylines.offset = offset;
        }
    });

    it('uses identical building geometry and skips missing heights with both default configurations', () => {
        const ring = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
        const random = vi.spyOn(Math, 'random');
        const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { data, compute } = prepareBoth({ type: 'FeatureCollection', features: [
            { type: 'Feature', properties: { height: 20, min_height: 3 }, geometry: { type: 'Polygon', coordinates: [ring] } },
            { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } },
        ] }, 'buildings');
        expect(compute.geometries).toEqual(data.geometry);
        expect(compute.geometries.length).toBeGreaterThan(0);
        expect(compute.components).toEqual(data.components);
        expect(compute.components!.filter(c => c.nTriangles).map(c => c.featureIndex)).toEqual([0]);
        const heights = compute.geometries.flatMap(g => Array.from(g.position).filter((_value, i) => i % 3 === 2));
        expect(Math.min(...heights)).toBe(3);
        expect(Math.max(...heights)).toBe(20);
        expect(random).not.toHaveBeenCalled();
        expect(warning).toHaveBeenCalled();
    });
});
