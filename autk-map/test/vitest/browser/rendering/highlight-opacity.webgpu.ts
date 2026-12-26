import type { FeatureCollection, Geometry } from 'geojson';
import { test } from 'vitest';
import { assert, mapCase } from '../../../fixtures/map-scene';
import type { Triangles3DLayer } from '../../../../src/layer-triangles3D';

const of = (geometry: Geometry): FeatureCollection => ({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry }] });
const area = (half: number) => of({ type: 'Polygon', coordinates: [[[-half, -half], [half, -half], [half, half], [-half, half], [-half, -half]]] });
const RED = { r: 255, g: 0, b: 0, alpha: 1 };

/** The color of a highlight of this strength over the red ground. */
const over = (highlight: [number, number, number], strength: number) => [255 * (1 - strength) + highlight[0] * strength, highlight[1] * strength, highlight[2] * strength, 255];

test('a highlighted area lets the ground through as its layer does, at half strength at least', mapCase(async ({ map, pixels, orderedLayers, rgba, near }) => {
    map.loadCollection('ground', { type: 'polygons', collection: area(5) });
    const source = area(4);
    const id = 2 ** 40 + 7;
    Object.assign(source.features[0], { autkId: id });
    map.loadCollection('area', { type: 'polygons', collection: source });
    map.updateRenderInfo('ground', { color: RED, showBorders: false });
    map.style.setHighlightColor('#00ff00');
    map.style.setHoverColor('#0000ff');
    const ids = map.getFeatureIds('area');
    assert(ids.length === 1 && ids[0] === id, 'Map preserves the large feature ID');
    map.updateRenderInfo('area', { isClick: true, showBorders: false });
    map.setSelection('area', ids);
    map.updateRenderInfo('ground', { isClick: true }, { keepSelection: true });
    near(rgba(await pixels(orderedLayers()), 64, 64), over([0, 255, 0], 1), 'Preserved highlight after changing click target');
    // An area that nobody can see lights up too, and one that hides the ground hides it still.
    for (const [opacity, strength] of [[0, 0.5], [0.1, 0.5], [0.8, 0.8], [1, 1]]) {
        map.updateRenderInfo('area', { opacity, showBorders: false });
        map.setSelection('area', ids);
        near(rgba(await pixels(orderedLayers()), 64, 64), over([0, 255, 0], strength), `Selected area at opacity ${opacity}`);
        map.setHover('area', ids);
        near(rgba(await pixels(orderedLayers()), 64, 64), over([0, 0, 255], strength), `Hovered area at opacity ${opacity}`);
        map.setHover('area', []);
    }
}));

test('highlighted lines, points and buildings stay opaque on a faint layer', mapCase(async ({ map, pixels, layer, rgba, near }) => {
    map.setView({ center: { longitude: 0, latitude: 0 } });
    map.style.setHighlightColor('#00ff00');
    map.loadCollection('ground', { type: 'polygons', collection: area(5) });
    map.updateRenderInfo('ground', { color: RED, showBorders: false });
    map.loadCollection('line', { type: 'polylines', collection: of({ type: 'LineString', coordinates: [[-3, 0], [3, 0]] }) });
    map.loadCollection('point', { type: 'points', collection: of({ type: 'Point', coordinates: [0, 0] }) });
    for (const id of ['line', 'point']) {
        map.updateRenderInfo(id, { opacity: 0.1, polylinesWidth: 1, pointSize: 1 });
        map.setSelection(id, map.getFeatureIds(id));
        near(rgba(await pixels([layer('ground'), layer(id)]), 64, 64), [0, 255, 0, 255], `Selected ${id}`);
    }

    map.loadMesh('building', {
        geometry: [{ position: new Float32Array([-3, -3, 0, 3, -3, 0, 0, 3, 0]), indices: new Uint32Array([0, 1, 2]) }],
        components: [{ nPoints: 3, nTriangles: 1 }],
    });
    const building = layer('building') as Triangles3DLayer;
    map.updateRenderInfo('building', { opacity: 0.1 });
    const alpha = async () => rgba(await pixels([], undefined, [building]), 64, 64)[3];
    assert(await alpha() < 64, 'The building should be faint before it is selected');
    map.setComponentSelection('building', [0]);
    assert(await alpha() === 255, 'Selected building');
}));
