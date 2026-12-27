import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource, MapEvent, TILE_SOURCES, type TileSelection } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample, setExampleState } from '../example';

async function main() {
    const map = new AutkMap(document.querySelector('canvas')!, { pickOn: 'click' });
    let timer: ReturnType<typeof setInterval> | undefined;
    onExampleDispose(() => {
        clearInterval(timer);
        map.destroy();
    });
    await map.init();
    const band = document.querySelector<HTMLSelectElement>('#tile-band');
    if (band) {
        const source = await createCogTileSource({
            url: `${import.meta.env.BASE_URL}data/rgb-imagery.tif`, attribution: 'Autark sample',
        });
        map.setView({ center: { longitude: -77.76, latitude: 24.56 }, zoom: 8 });
        map.loadTiles('image', { source, pickZoom: 10 });
        map.updateColorMap('image', { colorMap: {
            interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
            domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 255] },
        } });
        map.updateRenderInfo('image', { isColorMap: true });
        band.onchange = () => map.updateRasterBand('image', { band: Number(band.value) });
    } else {
        map.setView({ center: { longitude: -43.1, latitude: -22.9 }, zoom: 13 });
        map.loadTiles('image', { source: TILE_SOURCES.esriWorldImagery, pickZoom: 15 });
    }
    map.updateRenderInfo('image', { isClick: true, isHover: true });

    const output = document.querySelector<HTMLOutputElement>('#tile-count')!;
    const clear = document.querySelector<HTMLButtonElement>('#clear-tiles')!;
    const restore = document.querySelector<HTMLButtonElement>('#restore-tiles')!;
    let saved: TileSelection | undefined;
    function show(selection?: TileSelection) {
        const count = selection?.size ?? 0;
        if (count) saved = selection;
        clear.disabled = count === 0;
        restore.disabled = !saved || count > 0;
        output.value = `${count} tile${count === 1 ? '' : 's'} selected`;
    }
    map.events.on(MapEvent.CLICK, event => {
        if (event.kind === 'tile' && event.layerId === 'image') show(event.selection);
    });
    clear.onclick = () => {
        map.setSelection('image', []);
        show();
    };
    restore.onclick = () => {
        if (!saved) return;
        map.setSelection('image', saved);
        show(saved);
    };

    map.draw();
    timer = setInterval(() => {
        const stats = map.getTileStats('image');
        if (!stats?.idle || !stats.selectedTiles) return;
        clearInterval(timer);
        if (stats.missingTiles) setExampleState('error', 'Some tiles could not be loaded.');
        else setExampleState('ready', 'Interactive map');
    }, 100);
}

void runExample(main, true);
