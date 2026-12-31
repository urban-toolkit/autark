import { ColorMapDomainStrategy, ColorMapInterpolator, reprojectBounds } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';
import { rasterOpacity, resetLenses } from './lens-example';
import { attribution, loadManhattan } from './sentinel-context';

void runExample(async () => {
    const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
    const lifetime = new AbortController();
    onExampleDispose(() => { lifetime.abort(); map.destroy(); });
    await map.init();
    const [image] = await Promise.all([
        fetch(import.meta.env.BASE_URL + 'data/manhattan-sentinel.tif', { signal: lifetime.signal }),
        loadManhattan(map, lifetime.signal),
    ]);
    if (!image.ok) throw new Error('Could not load the Sentinel-2 image.');
    const blob = await image.blob();
    lifetime.signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    onExampleDispose(() => URL.revokeObjectURL(url));
    for (const [id, band, west, strokeColor] of [
        ['Red', 2, -73.985, '#075eae'], ['Near infrared', 3, -73.968, '#c94a00'],
    ] as const) {
        // Each layer reads its own band from the same local download.
        const source = await createCogTileSource({ url, bands: [band], attribution });
        lifetime.signal.throwIfAborted();
        map.loadTiles(id, { source });
        map.updateColorMap(id, { colorMap: {
            interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 5500] },
        } });
        const bounds = reprojectBounds([west, 40.774, west + 0.015, 40.79], 'EPSG:4326', map.workspaceCrs);
        map.lenses.set(id, { shape: { type: 'rectangle', bounds }, style: { strokeColor } });
        map.updateRenderInfo(id, { isColorMap: true, lensId: id });
    }
    map.setLayerOrder(['land', 'parks', 'water', 'streets', 'Red', 'Near infrared']);
    map.fitBounds(reprojectBounds([-73.99, 40.77, -73.948, 40.794], 'EPSG:4326', map.workspaceCrs));
    const swap = document.querySelector<HTMLButtonElement>('#swap')!;
    swap.onclick = () => {
        const red = map.lenses.get('Red')!;
        const infrared = map.lenses.get('Near infrared')!;
        map.lenses.set(red.id, { ...red, shape: infrared.shape });
        map.lenses.set(infrared.id, { ...infrared, shape: red.shape });
    };
    swap.disabled = false;
    onExampleDispose(() => { swap.onclick = null; });
    resetLenses(map, rasterOpacity(map, ['Red', 'Near infrared']));
});
