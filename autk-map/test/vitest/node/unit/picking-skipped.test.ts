import { describe, expect, it, vi } from 'vitest';
import { allocateFeatureId, EventEmitter, ensureAutkIds, TriangulatorPoints } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { AutkMap } from '../../../../src/map';
import { SpriteLayer } from '../../../../src/layer-sprite';
import { featureIdsForComponents, MapPickingController } from '../../../../src/map-picking';
import { MapEvent, type MapEventRecord } from '../../../../src/types-events';
import { decodePickingColor, encodePickingColor, validatePickingComponentCount } from '../../../../src/picking-color';
import { PipelineTrianglePicking } from '../../../../src/pipeline-triangle-picking';

/** The picking ids the pipeline would upload for a layer of two triangles, one per component. */
function uploadedIds(skippedVertices: number[]) {
    const writes: Float32Array[] = [];
    const pipeline = Object.create(PipelineTrianglePicking.prototype) as any;
    pipeline._dimension = 2;
    pipeline._renderer = { device: { queue: { writeBuffer: (_buffer: unknown, _offset: number, data: Float32Array) => writes.push(data) } } };
    pipeline._positionBuffer = {};
    pipeline._indicesBuffer = {};
    pipeline._objectIdsBuffer = {};
    const layer = {
        position: new Float32Array(12),                        // six vertices
        indices: new Uint32Array([0, 1, 2, 3, 4, 5]),          // two triangles
        components: [{ nTriangles: 1 }, { nTriangles: 2 }],   // cumulative: one triangle each
        skippedVertices: new Float32Array(skippedVertices),
    };
    pipeline.updateVertexBuffers(layer);
    return writes[writes.length - 1]; // the object-id buffer is written last
}

const idOf = (ids: Float32Array, vertex: number) => [...ids.slice(vertex * 3, vertex * 3 + 3)];
const noHit = [0, 0, 0];

describe('component picking boundaries', () => {
    it('reserves black for misses and rejects overflow before replacing components', () => {
        expect(decodePickingColor(0, 0, 0)).toBe(-1);
        validatePickingComponentCount(0xffffff);
        const [r, g, b] = encodePickingColor(0xfffffe);
        expect(decodePickingColor(r * 255, g * 255, b * 255)).toBe(0xfffffe);
        const layer = new SpriteLayer({ id: 'test', typeLayer: 'points' }, {} as never, { geometry: [], components: [] });
        const original = layer.components;
        expect(() => layer.loadComponent(new Array(0x1000000))).toThrow(RangeError);
        expect(layer.components).toBe(original);
    });

    it('maps component 1 past the missing B geometry to both instances of C', () => {
        const collection: FeatureCollection = {
            type: 'FeatureCollection',
            features: [
                { type: 'Point', coordinates: [0, 0] }, null,
                { type: 'MultiPoint', coordinates: [[10, 0], [20, 0]] },
            ].map((geometry, i) => ({ type: 'Feature', properties: {}, autkId: 41 + i, geometry })),
        } as FeatureCollection;
        const { instances, components } = TriangulatorPoints.buildInstances(collection, [0, 0]);
        const layer = new SpriteLayer({ id: 'abc', typeLayer: 'points' }, {} as never,
            { geometry: [], components, pointInstances: instances });
        expect(components.map(component => component.autkId)).toEqual([41, 43]);
        expect(components[1]).not.toHaveProperty('featureIndex');
        layer.setSelection([1]);
        expect([...layer.highlightedVertices]).toEqual([0, 1, 1]);
        layer.setSkipped([1]);
        expect([...layer.skippedVertices]).toEqual([0, 1, 1]);
        layer.setSkipped([]);
        expect([...layer.skippedVertices]).toEqual([0, 0, 0]);
    });

    it('resolves IDs against a reordered subset without shifting missing or unrenderable features', () => {
        const source: FeatureCollection = {
            type: 'FeatureCollection',
            features: [90, 1, 0, 47].map(autkId => ({
                type: 'Feature', autkId, properties: {}, geometry: { type: 'Point', coordinates: [autkId, 0] },
            })),
        };
        const original = ensureAutkIds(source).features.map(f => f.autkId);
        // ID 1 is absent. ID 0 has a record but no geometry. Both are valid component offsets.
        const subset = { ...source, features: [
            source.features[3], { ...source.features[2], geometry: null }, source.features[0],
        ] };
        const ids = ensureAutkIds(subset).features.map(f => f.autkId);
        const { instances, components } = TriangulatorPoints.buildInstances(subset, [0, 0]);
        const layer = new SpriteLayer({ id: 'lots', typeLayer: 'points' }, {} as never,
            { geometry: [], components, pointInstances: instances });
        const map: AutkMap = Object.assign(Object.create(AutkMap.prototype), {
            _layerManager: { searchByLayerId: () => layer },
            _layerFeatures: new WeakMap([[layer, { ids }]]),
        });

        map.setSelection('lots', original.slice(0, 3));
        expect([...layer.highlightedVertices]).toEqual([0, 1]);
        map.setSkipped('lots', original.slice(1));
        expect([...layer.skippedVertices]).toEqual([1, 0]);
        map.setSelection('lots', original.slice(1, 3));
        expect(layer.highlightedIds).toEqual([]);
        map.setSkipped('lots', []);
        expect([...layer.skippedVertices]).toEqual([0, 0]);
    });

    it('deduplicates multipart hits and never publishes a component offset as a session ID', () => {
        const components = [{ autkId: 0 }, { autkId: 87 }, { autkId: 87 }];
        expect(featureIdsForComponents({ components } as never, [2, 1, 0])).toEqual([87, 0]);
        expect(featureIdsForComponents({ components: [{}, {}] } as never, [1, 0])).toEqual([]);
    });

    it.each(['reload', 'components', 'visibility', 'size', 'disable'])('drops outstanding clicks and hovers after %s', async change => {
        const data = { geometry: [], components: [{ autkId: allocateFeatureId(), nPoints: 1, nTriangles: 2 }], pointInstances: new Float32Array(2) };
        const createLayer = () => new SpriteLayer({ id: 'abc', typeLayer: 'points' }, { isClick: true } as never, data);
        const layer = createLayer();
        let current = layer;
        const events = new EventEmitter<MapEventRecord>();
        const click = vi.fn();
        const onHover = vi.fn();
        events.on(MapEvent.CLICK, click);
        const controller = new MapPickingController({ readPickingResults: async () => [0] } as never,
            { searchByLayerId: () => current } as never, events);
        const pick = { layer, pickableLayer: layer, x: 0, y: 0 };
        controller.resolvePickingReadback(pick, 0);
        controller.resolvePickingReadback({ ...pick, onHover }, 1);
        if (change === 'reload') current = createLayer();
        if (change === 'components') layer.loadLayerData(data);
        if (change === 'visibility') layer.setSkipped([0]);
        if (change === 'size') layer.updateLayerRenderInfo({ pointSize: 32 });
        if (change === 'disable') layer.updateLayerRenderInfo({ isClick: false });
        await Promise.resolve();
        expect(click).not.toHaveBeenCalled();
        expect(onHover).not.toHaveBeenCalled();
        expect(layer.highlightedIds).toEqual([]);
    });
});

describe('picking ids of skipped features', () => {
    it('gives every vertex of a feature its id when nothing is skipped', () => {
        const ids = uploadedIds([0, 0, 0, 0, 0, 0]);
        expect(idOf(ids, 0)).not.toEqual(noHit);
        expect(idOf(ids, 1)).toEqual(idOf(ids, 0));
        expect(idOf(ids, 3)).not.toEqual(noHit);
        expect(idOf(ids, 3)).not.toEqual(idOf(ids, 0)); // a different feature has a different id
    });

    it('leaves a skipped feature as "no hit", and the others unchanged', () => {
        const all = uploadedIds([0, 0, 0, 0, 0, 0]);
        const ids = uploadedIds([1, 1, 1, 0, 0, 0]); // the first feature is skipped
        for (const vertex of [0, 1, 2]) expect(idOf(ids, vertex)).toEqual(noHit);
        for (const vertex of [3, 4, 5]) expect(idOf(ids, vertex)).toEqual(idOf(all, vertex));
    });

    it('leaves every feature as "no hit" when all are skipped', () => {
        const ids = uploadedIds([1, 1, 1, 1, 1, 1]);
        expect([...ids].every((value) => value === 0)).toBe(true);
    });

    it('restores a feature that is no longer skipped', () => {
        const hidden = uploadedIds([1, 1, 1, 0, 0, 0]);
        const shown = uploadedIds([0, 0, 0, 0, 0, 0]);
        expect(idOf(hidden, 0)).toEqual(noHit);
        expect(idOf(shown, 0)).not.toEqual(noHit);
    });
});
