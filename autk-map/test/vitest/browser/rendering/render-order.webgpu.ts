import { test, vi } from 'vitest';
import { assert, mapCase, sparsePoints, type Scene } from '../../../fixtures/map-scene';
import { forkSamples, roadForks } from '../../../../../autk-core/test/fixtures/road-forks';
import { RegionDrawer } from '../../../../src/region-drawer';
import type { MapEventData } from '../../../../src/types-events';
import { MapEvent } from '../../../../src/types-events';
import { StaticHeightSource } from '../../../../src/height-source';
import { type AutkId, Camera, heightfieldFromRaster } from '@urban-toolkit/autk-core';
import type { Layer } from '../../../../src/layer';
import type { Triangles3DLayer } from '../../../../src/layer-triangles3D';
import type { FeatureCollection, Geometry } from 'geojson';

const square = (halfSize: number): FeatureCollection => ({ type: 'FeatureCollection', features: [{
    type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[
        [-halfSize, -halfSize], [halfSize, -halfSize], [halfSize, halfSize], [-halfSize, halfSize], [-halfSize, -halfSize],
    ]] },
}] });

// The picking texture stores compact component IDs, even for features beyond 32 bits.
const largeId = 2 ** 40 + 7;

function ground({ map }: Scene) {
    const lower = square(4);
    Object.assign(lower.features[0], { autkId: largeId });
    map.loadCollection('lower', { collection: lower, type: 'polygons' });
    map.loadCollection('upper', { collection: square(5), type: 'polygons' });
    map.updateRenderInfo('lower', { color: { r: 255, g: 0, b: 0, alpha: 1 }, showBorders: true, strokeColor: { r: 255, g: 0, b: 0, alpha: 1 } });
    map.updateRenderInfo('upper', { color: { r: 0, g: 0, b: 255, alpha: 1 }, showBorders: false, opacity: 1 });
}

function roofsLayer({ map, layer }: Scene) {
    map.loadMesh('buildings', {
        geometry: [2, 0].map(z => ({ position: new Float32Array([-3, -3, z, 3, -3, z, 0, 3, z]), indices: new Uint32Array([0, 1, 2]) })),
        components: [{ autkId: 0 as AutkId, nPoints: 3, nTriangles: 1 }, { autkId: 79 as AutkId, nPoints: 3, nTriangles: 1 }],
    });
    const building = layer('buildings') as Triangles3DLayer;
    building.updateLayerRenderInfo({ color: { r: 0, g: 255, b: 0, alpha: 1 } });
    return building;
}

function pointsAndLines({ map }: Scene) {
    const primitives: Array<[string, Geometry]> = [
        ['line', { type: 'LineString', coordinates: [[-3, 0], [3, 0]] }],
        ['point', { type: 'Point', coordinates: [0, 0] }],
    ];
    for (const [id, geometry] of primitives) {
        map.loadCollection(id, { collection: { type: 'FeatureCollection', features: [
            ...(id === 'point' ? [{ type: 'Feature' as const, properties: {}, geometry: null }] : []),
            { type: 'Feature', properties: {}, geometry: {
                type: 'GeometryCollection', geometries: [{ type: 'GeometryCollection', geometries: [geometry] }],
            } },
        ] } });
        map.updateRenderInfo(id, { color: { r: 0, g: 255, b: 0, alpha: 1 }, pointSize: 1, polylinesWidth: 1 });
    }
}

const raster: FeatureCollection = { type: 'FeatureCollection', bbox: [-5, -5, 5, 5], features: [{
    type: 'Feature', geometry: square(5).features[0].geometry, properties: { rasterResX: 2, rasterResY: 2, band: [3, 3, 3, 3] },
}] };

test('polygon order, transparency and picking remain consistent under pitch and zoom', mapCase(async scene => {
    const { map, pixels, orderedLayers, layer, rgba, near, identical } = scene;
    ground(scene);
    map.updateRenderInfo('upper', { opacity: 0.5 });
    near(rgba(await pixels(orderedLayers()), 64, 64), [127, 0, 128, 255], 'Translucent upper layer');
    map.setLayerOrder(['upper', 'lower']);
    near(rgba(await pixels(orderedLayers()), 64, 64), [255, 0, 0, 255], 'Reversed draw order');
    map.setLayerOrder([]);
    near(rgba(await pixels(orderedLayers()), 64, 64), [127, 0, 128, 255], 'Restored default draw order');

    map.updateRenderInfo('upper', { opacity: 1 });
    near(rgba(await pixels([layer('lower'), layer('upper')]), 111, 64), [0, 0, 255, 255], 'Upper fill covers lower border');
    map.fitBounds();
    const fitted = await pixels([layer('lower')], layer('lower'), [], map.camera);
    assert(fitted[(12 * 128 + 12) * 4] === 1, 'Small polygon is cropped by its layer order');

    const visible = await pixels([layer('upper')]);
    const picked = await pixels([layer('upper')], layer('upper'));
    map.setLayerOrder(['upper', 'lower']);
    identical(visible, await pixels([layer('upper')]), 'Layer order changed visible coordinates');
    identical(picked, await pixels([layer('upper')], layer('upper')), 'Layer order changed picking coordinates');
    const pitched = new Camera({ eye: [0, -12, 15], lookAt: [0, 0, 0], up: [0, 1, 0] });
    pitched.resize(128, 128);
    const tilted = await pixels([layer('upper')], layer('upper'), [], pitched);
    map.setLayerOrder([]);
    identical(tilted, await pixels([layer('upper')], layer('upper'), [], pitched), 'Layer order changed pitched geometry');
    // Exercise the same orthographic overlay pass used for terrain draping.
    const overlay = new Camera();
    overlay.setOrthographicBounds(-6, 6, -6, 6);
    const terrainOverlays = () => orderedLayers().filter(target => target === layer('lower') || target === layer('upper'));
    map.setLayerOrder(['upper', 'lower']);
    near(rgba(await pixels(terrainOverlays(), undefined, [], overlay), 64, 64), [255, 0, 0, 255], 'Custom terrain overlay order');
    map.setLayerOrder([]);
    near(rgba(await pixels(terrainOverlays(), undefined, [], overlay), 64, 64), [0, 0, 255, 255], 'Default terrain overlay order');
    map.loadCollection('regional', { collection: square(200000), type: 'polygons' });
    map.updateRenderInfo('regional', { showBorders: false });
    map.fitBounds([-200000, -200000, 200000, 200000]);
    const regional = await pixels([layer('regional')], layer('regional'), [], map.camera);
    assert(regional[(64 * 128 + 64) * 4] === 1 && regional[(12 * 128 + 12) * 4] === 1,
        'Large fitted ground is beyond the far clipping plane');
}));

test('road seams, crossings and forks preserve visible coverage and feature ownership', mapCase(async scene => {
    const { map, pixels, layer, near, rgba } = scene;
    map.setView({ center: { longitude: 0, latitude: 0 } });
    // West and north branches leave the southeast quadrant uncovered with flat caps.
    map.loadCollection('bend', { type: 'roads', collection: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[-4, 0], [0, 0]] } },
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [0, 4]] } },
    ] } });
    const bend = layer('bend');
    map.updateRenderInfo('bend', { color: { r: 0, g: 255, b: 0, alpha: 1 }, polylinesWidth: 2 });
    const joined = await pixels([bend]);
    const owners = await pixels([], bend);
    for (let x = 65; x < 70; x++) {
        for (let y = 65; y < 70; y++) {
            near(rgba(joined, x, y), [0, 255, 0, 255], 'Road join gap');
            const owner = owners[(y * 128 + x) * 4];
            assert(owner === 1 || owner === 2, 'Road join missed picking');
            if (x !== y) assert(owner === (x < y ? 1 : 2), 'Road join picked the wrong branch');
        }
    }
    map.setSkipped('bend', [map.getFeatureIds('bend')[0]]);
    const hidden = await pixels([], bend);
    assert(hidden[(69 * 128 + 65) * 4] === 0 && hidden[(65 * 128 + 69) * 4] === 2, 'Join ignored the branch mask');
    map.updateRenderInfo('bend', { polylinesWidth: 0.2 });
    assert((await pixels([], bend))[(65 * 128 + 69) * 4] === 0, 'Road join failed to resize');
    map.removeLayer('bend');

    for (const reverse of [false, true]) {
        const streets: Geometry[] = [
            { type: 'LineString', coordinates: [[-10, 0], [0, 0], [10, 0]] },
            { type: 'LineString', coordinates: [[0, -10], [0, 0], [0, 10]] },
        ];
        if (reverse) streets.reverse();
        map.loadCollection('crossing', { type: 'roads', collection: { type: 'FeatureCollection',
            features: streets.map(geometry => ({ type: 'Feature', properties: {}, geometry })),
        } });
        map.updateRenderInfo('crossing', { polylinesWidth: 2 });
        const ids = await pixels([], layer('crossing'));
        for (let y = 58; y < 70; y++) {
            for (let x = 58; x < 70; x++) {
                const dx = Math.abs(x - 63.5);
                const dy = Math.abs(y - 63.5);
                const owner = ids[(y * 128 + x) * 4];
                assert(owner === 1 || owner === 2, 'Gap at shared crossing');
                if (dx !== dy) assert(owner === ((dx > dy) !== reverse ? 1 : 2), 'Order-dependent crossing');
            }
        }
        map.removeLayer('crossing');
    }

    map.loadCollection('forks', { type: 'roads', collection: roadForks });
    const forks = layer('forks');
    for (const [x, y] of forkSamples) {
        const view = new Camera();
        view.resetCamera([0, 1, 0], [x, y, 0], [x, y, 3]);
        view.resize(128, 128);
        const visible = await pixels([forks], undefined, [], view);
        const ids = await pixels([], forks, [], view);
        for (let i = 60; i < 68; i++) {
            for (let j = 60; j < 68; j++) {
                assert(rgba(visible, i, j)[3] > 0, 'Visible gap at unequal-width fork');
                assert(ids[(j * 128 + i) * 4] > 0, 'Picking gap at unequal-width fork');
            }
        }
    }
    map.removeLayer('forks');
}));

test('point and line rendering, picking, interaction uploads and raster order', mapCase(async scene => {
    const { map, pixels, layer, orderedLayers, near, rgba, identical, stateUploads } = scene;
    ground(scene);
    pointsAndLines(scene);
    for (const id of ['line', 'point']) {
        const target = layer(id);
        const before = await pixels([target], target);
        assert(before[(64 * 128 + 64) * 4] === 1, `${id} picking missed the feature`);
        map.setLayerOrder([id, 'lower']);
        identical(before, await pixels([target], target), `${id} picking moved with layer order`);
        near(rgba(await pixels([target]), 64, 64), [0, 255, 0, 255], `${id} visible location`);
    }
    const line = layer('line');
    map.setSkipped('line', [map.getFeatureIds('line')[0]]);
    near(rgba(await pixels([line]), 64, 64), [0, 0, 0, 0], 'Hidden line is not visible');
    assert((await pixels([], line))[(64 * 128 + 64) * 4] === 0, 'Hidden line is not pickable');
    map.setSkipped('line', []);
    assert((await pixels([], line))[(64 * 128 + 64) * 4] === 1, 'Restored line is pickable before the visible pass');
    near(rgba(await pixels([line]), 64, 64), [0, 255, 0, 255], 'Restored line is visible');
    for (const [id, highlight, skip, picking, border] of [
        ['lower', 'Highlighted data buffer', 'Skipped data buffer', 'Object id buffer', true],
        ['point', 'Point highlighted buffer', 'Point skipped buffer', 'Point picking ids buffer', false],
    ] as const) {
        const target = layer(id);
        const draw = () => pixels([target], target);
        const before = await draw();
        const highlightBuffers = border ? [highlight, 'Border interaction buffer'] : [highlight];
        map.setSelection(id, [map.getFeatureIds(id)[id === 'point' ? 1 : 0]]);
        identical(before, await stateUploads(draw, highlightBuffers), `${id} selection changed picking IDs`);
        map.setHover(id, [map.getFeatureIds(id)[id === 'point' ? 1 : 0]]);
        identical(before, await stateUploads(draw, highlightBuffers), `${id} hover changed picking IDs`);
        map.setHover(id, []);
        await stateUploads(draw, highlightBuffers);
        const index = (64 * 128 + 64) * 4;
        map.setSkipped(id, [map.getFeatureIds(id)[id === 'point' ? 1 : 0]]);
        assert((await stateUploads(() => pixels([], target), [picking]))[index] === 0, `Hidden ${id} is pickable`);
        near(rgba(await stateUploads(() => pixels([target]), border ? [skip, skip] : [skip]), 64, 64), [0, 0, 0, 0], `Hidden ${id} is visible`);
        map.setSkipped(id, []);
        identical(before, await stateUploads(draw, border ? [skip, skip, picking] : [skip, picking]), `${id} picking did not restore`);
    }
    map.loadCollection('raster', { collection: raster, type: 'raster', property: 'band' });
    const rasterPixels = await pixels([layer('raster')]);
    assert(rasterPixels[(64 * 128 + 64) * 4 + 3] > 0, 'Raster did not render');
    map.setLayerOrder(['raster', 'line']);
    near(rgba(await pixels(orderedLayers().filter(target => target === layer('raster') || target === layer('line'))), 64, 64),
        [0, 255, 0, 255], 'Line renders over raster after reordering');
    identical(rasterPixels, await pixels([layer('raster')]), 'Raster moved with layer order');
}));

test('roof depth, scale, selection and terrain elevation agree with picking', mapCase(async scene => {
    const { map, pixels, layer, rgba, identical, stateUploads, device, resources } = scene;
    ground(scene);
    const building = roofsLayer(scene);
    // The nearer roof is submitted first; real depth must keep the farther roof from replacing its ID.
    const roofs = await pixels([], building, [building]);
    assert(roofs[(64 * 128 + 64) * 4] === 1, '3D picking no longer keeps the nearest roof');
    const composite = await pixels([layer('upper')], undefined, [building]);
    const center = rgba(composite, 64, 64);
    assert(center[1] > 80 && center[2] < 5, 'Building composite did not cover the 2D stack');
    const revision = building.pickingRevision;
    map.updateRenderInfo('buildings', { buildingHeightScale: 2 });
    assert(building.pickingRevision !== revision, 'Height change left cached picking valid');
    const scaledPick = await stateUploads(() => pixels([], building, [building]),
        ['Building terrain height uniform', 'Picking terrain height uniform']);
    const scaledScene = await pixels([layer('upper')], undefined, [building]);
    assert(scaledPick.some((v, i) => v !== roofs[i]), 'Height scale did not move picking');
    assert(scaledScene.some((v, i) => v !== composite[i]), 'Height scale did not move the visible roof');
    map.updateRenderInfo('buildings', { buildingHeightScale: 1 });
    map.setLayerOrder(['buildings', 'upper']);
    identical(roofs, await pixels([], building, [building]), 'Building picking adds artificial height');
    identical(composite, await pixels([layer('upper')], undefined, [building]), 'Building geometry adds artificial height');
    map.style.setHighlightColor('#0000ff');
    map.style.setHoverColor('#ff0000');
    map.updateRenderInfo('buildings', { isClick: true });
    building.setSelection([0, 1]);
    building.setHoveredIds([0]);
    const hoverColor = rgba(await pixels([], undefined, [building]), 64, 64);
    assert(hoverColor[0] > 80 && hoverColor[2] < 5, `Hover did not override selection color: ${hoverColor}`);
    assert(building.highlightedIds.join(',') === '0,1', 'Hover changed the selection');
    building.setHoveredIds([]);
    const selectionColor = rgba(await pixels([], undefined, [building]), 64, 64);
    assert(selectionColor[2] > 80 && selectionColor[0] < 5, `Clearing hover did not restore selection: ${selectionColor}`);
    map.updateRenderInfo('buildings', { isClick: false });
    const drawBuilding = () => pixels([], building, [building]);
    await drawBuilding();
    building.toggleHighlightedIds([1]);
    identical(roofs, await stateUploads(drawBuilding, ['Highlighted data buffer']), 'Building click changed picking');
    map.setSkipped('buildings', [0 as AutkId]);
    const rear = await stateUploads(drawBuilding, ['Skipped data buffer', 'Object id buffer']);
    assert(rear[(64 * 128 + 64) * 4] === 2, 'Hidden roof still blocks picking');
    map.setSkipped('buildings', []);
    identical(roofs, await stateUploads(drawBuilding, ['Skipped data buffer', 'Object id buffer']), 'Restored roof did not pick');
    const heightfield = heightfieldFromRaster(raster, 'band', [0, 0]);
    const heights = device.createTexture({ size: [2, 2, 1], format: 'r32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    resources.push(heights);
    device.queue.writeTexture({ texture: heights }, heightfield.data, { bytesPerRow: 8 }, [2, 2]);
    building.setTerrainHeightSource(new StaticHeightSource(heightfield), heights.createView({ dimension: '2d-array' }));
    const raised = await pixels([], building, [building]);
    assert(raised[(64 * 128 + 64) * 4] === 1, 'Terrain-relative building picking missed the nearest roof');
    assert(raised.some((value, i) => value !== roofs[i]), 'Terrain height did not move building geometry');
    map.setLayerOrder(['upper', 'buildings']);
    identical(raised, await pixels([], building, [building]), 'Terrain-relative picking moved with layer order');
    building.clearTerrainHeightSource();
}));

test('ground boundaries and vertices are occluded by buildings', mapCase(async scene => {
    const { map, host, renderer, flat, multisampled, depth, output, readback, near, rgba, identical } = scene;
    ground(scene);
    roofsLayer(scene);
    map.updateRenderInfo('buildings', { isClick: true, isHover: true });
    map.setSelection('buildings', map.getFeatureIds('buildings'));
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13.036753]);
    map.camera.resize(128, 128);
    map.camera.update();
    const beginMain = renderer.beginMainRenderPass;
    // Capture the production flat pass. A vertex and its adjoining dashes cross the front roof.
    const drawer = new RegionDrawer(map, host, { boundaryPlacement: 'ground' });
    const finish = renderer.finish;
    renderer.beginMainRenderPass = () => renderer.commandEncoder.beginRenderPass({
        colorAttachments: [{ view: multisampled.createView(), resolveTarget: output.createView(),
            loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 },
    });
    renderer.finish = () => {
        renderer.commandEncoder.copyTextureToBuffer({ texture: output }, { buffer: readback, bytesPerRow: 512 }, [128, 128]);
        finish.call(renderer);
    };
    const frame = async () => {
        flat.renderFrame();
        await readback.mapAsync(GPUMapMode.READ);
        const data = new Uint8Array(readback.getMappedRange()).slice();
        readback.unmap();
        return data;
    };
    try {
        const plain = await frame();
        drawer.setBoundary([[8, 64], [64, 64], [120, 64], [120, 100], [8, 100]]
            .map(([x, y]) => map.screenToLonLat(x, y)!), '#ff00ff');
        const selected = await frame();
        assert(!host.querySelector('.autk-draw-overlay')!.childElementCount, 'Committed ground outline also drew over the canvas');
        for (let x = 57; x < 72; x++) {
            near(rgba(selected, x, 64), rgba(plain, x, 64), 'Boundary painted over the building');
        }
        near(rgba(selected, 8, 64), [255, 255, 255, 255], 'Exposed vertex');
        near(rgba(selected, 18, 64), [255, 0, 255, 255], 'Exposed dash');
        near(rgba(selected, 23, 64), rgba(plain, 23, 64), 'Dash gap');
        drawer.setBoundary(null);
        identical(plain, await frame(), 'Clearing the selection left a boundary');
        } finally {
        drawer.destroy();
        renderer.beginMainRenderPass = beginMain;
        renderer.finish = finish;
    }
}));

for (const terrain of [false, true]) {
    test(`building picks follow visible depth and layer order on ${terrain ? 'terrain' : 'flat ground'}`, mapCase(async scene => {
        const { map, canvas, frame, rgba } = scene;
        vi.spyOn(canvas, 'setPointerCapture').mockImplementation(() => {});
        ground(scene);
        if (terrain) {
            map.loadTerrain({ source: { collection: { type: 'FeatureCollection', bbox: [-100, -100, 100, 100], features: [{
                type: 'Feature', geometry: null, properties: { rasterResX: 3, rasterResY: 3, height: Array(9).fill(0) },
            }] }, property: 'height' }, overlaySize: 128, validation: false });
        }
        const blocker = (z: number) => {
            map.loadMesh('red', {
                geometry: [{ position: new Float32Array([-3, -3, z, 3, -3, z, 0, 3, z]), indices: new Uint32Array([0, 1, 2]) }],
                components: [{ autkId: largeId as AutkId, nPoints: 3, nTriangles: 1 }],
            });
            map.updateRenderInfo('red', { color: { r: 255, g: 0, b: 0, alpha: 1 } });
        };
        const check = async (blocked: boolean, pointerType: 'touch' | 'mouse') => {
            map.setSelection('buildings', []);
            map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13.036753]);
            map.camera.resize(128, 128);
            map.camera.update();
            const clicked = new Promise<number[]>(resolve => {
                const listener = ({ kind, selection }: MapEventData) => {
                    if (kind !== 'feature') return;
                    map.events.off(MapEvent.CLICK, listener);
                    resolve(selection);
                };
                map.events.on(MapEvent.CLICK, listener);
            });
            const { left, top } = canvas.getBoundingClientRect();
            for (const type of ['pointerdown', 'pointerup']) {
                canvas.dispatchEvent(new PointerEvent(type, {
                    pointerId: 1, pointerType, isPrimary: true, clientX: left + 64, clientY: top + 64,
                    bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0,
                }));
            }
            const [red, green] = rgba(await frame(), 64, 64);
            assert(blocked ? red > green : green > red, `Unexpected roof color ${red},${green}`);
            const ids = await clicked;
            assert(blocked ? ids.length === 0 : ids.length === 1 && ids[0] === 0, `Unexpected roof pick [${ids}]`);
        };
        blocker(2);
        roofsLayer(scene);
        map.updateRenderInfo('buildings', { isClick: true });
        await check(false, 'touch');
        await check(false, 'mouse');
        for (const z of [2, 4, -1]) {
            map.removeLayer('red');
            blocker(z);
            await check(z >= 2, 'touch');
            await check(z >= 2, 'mouse');
            map.setSkipped('red', map.getFeatureIds('red'));
            await check(false, 'touch');
        }
    }, { pickOn: 'click' }));
}

test('hover and click reuse the picking pass until the scene changes', mapCase(async scene => {
    const { map, layer, renderer, flat, device } = scene;
    ground(scene);
    const building = roofsLayer(scene);
    pointsAndLines(scene);
    map.updateRenderInfo('buildings', { isClick: true, isHover: true });
    map.setSelection('buildings', map.getFeatureIds('buildings'));
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13.036753]);
    map.camera.resize(128, 128);
    map.camera.update();
    const beginPick = renderer.beginPickingRenderPass;
    const beginMain = renderer.beginMainRenderPass;
    let pickPasses = 0;
    let mainPasses = 0;
    renderer.beginPickingRenderPass = (...args) => { pickPasses++; return beginPick.apply(renderer, args); };
    renderer.beginMainRenderPass = (...args) => { mainPasses++; return beginMain.apply(renderer, args); };
    try {
        const rect = map.canvas.getBoundingClientRect();
        const x = renderer.cssWidth / 2;
        const y = renderer.cssHeight / 2;
        map.queueHover(x, y, rect.left + x, rect.top + y);
        flat.renderFrame(true);
        await device.queue.onSubmittedWorkDone();
        const click = (id: string) => new Promise<number[]>(resolve => {
            const listener = ({ kind, selection }: MapEventData) => {
                if (kind !== 'feature') return;
                map.events.off(MapEvent.CLICK, listener);
                resolve(selection);
            };
            map.events.on(MapEvent.CLICK, listener);
            layer(id).layerRenderInfo.pickedComps = [x, y];
            flat.renderFrame(true);
        });
        assert(!(await click('buildings')).includes(0), 'Cached click did not toggle the hovered roof');
        assert(Number(pickPasses) === 1 && Number(mainPasses) === 0, 'Hover and click should share one picking pass and skip the main pass');
        map.setSkipped('buildings', [0 as AutkId]);
        assert((await click('buildings')).length === 0, 'The hidden roof should not block the previously selected rear roof from being toggled');
        assert(Number(pickPasses) === 2, 'Hiding a roof should invalidate the picking cache');
        map.setSkipped('buildings', []);
        building.makeLayerDataDirty();
        assert((await click('buildings')).includes(0), 'Reloaded geometry and restored visibility should pick the front roof');
        assert(Number(pickPasses) === 3, 'Geometry changes should invalidate the picking cache');
        for (const id of ['lower', 'line', 'point']) {
            map.updateRenderInfo(id, { isClick: true });
            map.setSelection(id, []);
            const before = pickPasses;
            const autkId = map.getFeatureIds(id)[id === 'point' ? 1 : 0]!;
            if (id === 'lower') assert(autkId === largeId, 'Loading lost precision in the supplied ID');
            assert((await click(id)).includes(autkId), `${id} cache miss did not pick the active layer`);
            assert(!(await click(id)).includes(autkId), `${id} cache hit did not toggle selection`);
            assert(pickPasses === before + 1, `${id} should reuse the picking target`);
        }
            map.updateRenderInfo('point', { pointSize: 2 });
        await click('point');
        assert(Number(pickPasses) === 7, 'Point size should invalidate the cache');
        map.camera.resize(256, 128);
        await click('point');
        assert(Number(pickPasses) === 8 && Number(mainPasses) === 0, 'Projection changes should refresh picking without drawing the scene');
        renderer.resize(256, 128, 1);
        await click('point');
        assert(Number(pickPasses) === 9, 'A new picking texture should invalidate the cache');
        renderer.resize(128, 128, 1);
        map.camera.resize(128, 128);
        map.updateRenderInfo('point', { isClick: false, pointSize: 1 });
    } finally {
        renderer.beginPickingRenderPass = beginPick;
        renderer.beginMainRenderPass = beginMain;
        map.updateRenderInfo('buildings', { isClick: false, isHover: false });
    }
}));

test('hover, tooltip, selection and hidden features preserve IDs across missing geometry', mapCase(async scene => {
    const { map, flat } = scene;
    const { sprites, pickCenter } = sparsePoints(scene);
    map.setTooltip('abc', id => String(id));
    const hover = await new Promise<MapEventData>(resolve => {
        const hovered = (event: MapEventData) => {
            map.events.off(MapEvent.HOVER, hovered);
            resolve(event);
        };
        map.events.on(MapEvent.HOVER, hovered);
        map.queueHover(64, 64, 64, 64);
        flat.renderFrame(true);
    });
    if (hover.kind !== 'feature') throw new Error('Expected a feature hover');
    assert(hover.selection.join() === '43' && document.querySelector('[role="tooltip"]')?.textContent === '43',
        'Hover and tooltip must identify C');
    const hit = await pickCenter();
    if (hit.kind !== 'feature') throw new Error('Expected a feature click');
    assert(hit.hit === 43 && hit.selection.join() === '43', 'Component 1 must select C');
    map.setSkipped('abc', hit.selection);
    assert(!document.querySelector('[role="tooltip"]') && sprites.skippedVertices.join() === '0,1', 'Hide only C and clear hover');
    assert((await pickCenter()).hit === null, 'Hidden C must miss');
    map.setSkipped('abc', []);
    map.setSelection('abc', [map.getFeatureIds('abc')[1]]);
    assert(!sprites.highlightedIds.length, 'B must produce no highlight');
}));

test('interaction modes and tooltips on a scaled canvas', mapCase(async scene => {
    const { map, host, canvas, device, layer, flat } = scene;
    ground(scene);
    const building = roofsLayer(scene);
    const ui = map.ui as unknown as { makeLayerRow(layer: Layer): HTMLDivElement };
    const labels: string[] = [];
    const icons = new Set<string>();
    for (let i = 0; i < 4; i++) {
        const button = ui.makeLayerRow(building).querySelector<HTMLButtonElement>('button[aria-label^="buildings:"]')!;
        labels.push(button.getAttribute('aria-label')!);
        const icon = button.querySelector('svg');
        assert(icon?.getAttribute('aria-hidden') === 'true', 'Interaction icon must not replace the accessible label');
        icons.add(icon!.innerHTML);
        button.click();
    }
    assert(['Interaction only', 'Hover', 'Click', 'Hover + Click'].every((label, i) =>
        labels[i].startsWith(`buildings: ${label}.`)), `Wrong interaction mode cycle: ${labels.join('; ')}`);
    assert(icons.size === 4, 'Each interaction mode must have a distinct icon');
    assert(!map.activeHoverLayer && !map.activeClickLayer, 'Interaction-only mode still picks or hovers');

    host.style.transformOrigin = 'top left';
    host.style.transform = 'translate(24px, 16px) scale(0.5)';
    map.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 13]);
    map.camera.update();
    map.updateRenderInfo('lower', { isClick: true });
    map.setSelection('lower', [map.getFeatureIds('lower')[0]]);
    map.setTooltip('buildings', id => `<Building ${id}>`);
    const hovered: number[][] = [];
    map.events.on(MapEvent.HOVER, ({ kind, selection }) => { if (kind === 'feature') hovered.push(selection); });
    const rect = canvas.getBoundingClientRect();
    const x = rect.left + rect.width * 0.55;
    const y = rect.top + rect.height * 0.55;
    const move = () => canvas.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y }));
    move();
    flat.renderFrame();
    await device.queue.onSubmittedWorkDone();
    assert(!document.querySelector('[role="tooltip"]') && hovered.length === 0, 'A configured tooltip enabled hover');
    map.updateRenderInfo('buildings', { isHover: true });
    move();
    flat.renderFrame();
    let tooltip: HTMLElement | null = null;
    for (let attempt = 0; attempt < 120 && !tooltip; attempt++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        tooltip = document.querySelector('[role="tooltip"]');
    }
    assert(hovered.length === 1 && hovered[0].join() === '0', `Wrong hover pick on scaled canvas: ${JSON.stringify(hovered)}`);
    assert(tooltip?.textContent === '<Building 0>' && !tooltip.children.length, 'Tooltip was not rendered as plain text');
    const tooltipRect = tooltip!.getBoundingClientRect();
    assert(tooltipRect.left >= rect.left && tooltipRect.right <= rect.right + 1
        && tooltipRect.top >= rect.top && tooltipRect.bottom <= rect.bottom + 1, 'Tooltip escaped the scaled canvas');
    for (const type of ['pointerdown', 'pointerup']) {
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y,
            button: 0, buttons: type === 'pointerdown' ? 1 : 0 }));
    }
    assert(hovered.length === 1 && !!tooltip?.isConnected, 'A stationary single click cleared hover or its tooltip');
    map.setTooltip('buildings', null);
    assert(!document.querySelector('[role="tooltip"]') && map.activeHoverLayer === building, 'Removing the tooltip disabled hover');
    canvas.dispatchEvent(new PointerEvent('pointerleave'));
    assert(hovered.length === 2 && hovered[1].length === 0, 'Pointer leave did not clear hover');
    assert(map.activeClickLayer === layer('lower') && (layer('lower') as unknown as { highlightedIds: number[] }).highlightedIds.join() === '0',
        'Hover or tooltip changed click selection');
    map.updateRenderInfo('buildings', { isHover: false });
    map.updateRenderInfo('lower', { isClick: false });
    host.style.transform = '';
}));

test('coincident building walls retain consistent lighting', mapCase(async scene => {
    const { map, pixels, layer, near, rgba } = scene;
    map.setView({ center: { longitude: 0, latitude: 0 } });

    // Adjacent OSM parts can share a facade with opposite winding and different heights.
    const facade = new Camera();
    facade.resetCamera([0, 0, 1], [0, 0, 2], [3, 11, 5]);
    facade.resize(128, 128);
    const wall = async (id: string, heights: number[]) => {
        map.loadMesh(id, {
            geometry: heights.map(h => ({
                position: new Float32Array([-5, 0, 0, 5, 0, 0, 5, 0, Math.abs(h), -5, 0, Math.abs(h)]),
                indices: new Uint32Array(h > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 3, 1, 2, 3]),
            })),
            components: [{ nPoints: 4 * heights.length, nTriangles: 2 * heights.length }],
        });
        const target = layer(id) as Triangles3DLayer;
        target.updateLayerRenderInfo({ color: { r: 40, g: 60, b: 112, alpha: 1 } });
        const result = await pixels([], undefined, [target], facade);
        map.removeLayer(id);
        return result;
    };
    const single = await wall('single-wall', [7]);
    const lit = rgba(single, 64, 64);
    assert(lit[3] === 255 && lit[2] > 72, 'Expected a lit wall facing the camera');
    for (const heights of [[7, -5], [-5, 7]]) {
        const shared = await wall('shared-wall', heights);
        for (let y = 55; y < 75; y++) {
            for (let x = 48; x < 80; x++) {
                near(rgba(shared, x, y), lit, 'Opposite wall winding changed facade lighting');
            }
        }
    }
}));
