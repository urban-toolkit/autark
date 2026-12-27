import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, createCogTileSource } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample, setExampleState } from '../example';

async function main() {
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas);
    let query: AbortController | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    onExampleDispose(() => {
        clearInterval(timer);
        query?.abort();
        map.destroy();
    });
    await map.init();
    const source = await createCogTileSource({
        url: `${import.meta.env.BASE_URL}data/rgb-imagery.tif`, attribution: 'Autark sample',
    });
    map.setView({ center: { longitude: -77.76, latitude: 24.56 }, zoom: 8 });
    map.loadTiles('image', { source });

    const palette = document.querySelector<HTMLSelectElement>('#tile-palette')!;
    const band = document.querySelector<HTMLSelectElement>('#tile-band')!;
    const applyPalette = () => map.updateColorMap('image', { colorMap: {
        interpolator: palette.value === 'magma' ? ColorMapInterpolator.SEQ_MAGMA : ColorMapInterpolator.SEQ_VIRIDIS,
        domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 255] },
    } });
    applyPalette();
    map.updateRenderInfo('image', { isColorMap: true });
    band.onchange = () => map.updateRasterBand('image', { band: Number(band.value) });
    palette.onchange = applyPalette;

    const output = document.querySelector<HTMLOutputElement>('#sample-values')!;
    async function sample(x: number, y: number) {
        query?.abort();
        const point = map.screenToLonLat(x, y);
        if (!point) { output.value = 'Outside the ground plane'; return; }
        query = new AbortController();
        const { signal } = query;
        try {
            const values = await source.identify(...point, signal);
            if (!signal.aborted) output.value = values
                ? values.map((value, i) => `Band ${i + 1} · ${value ?? 'NoData'}`).join('  /  ')
                : 'Outside the image';
        } catch {
            if (!signal.aborted) output.value = 'Could not read this pixel.';
        }
    }
    canvas.onclick = event => void sample(event.offsetX, event.offsetY);
    document.querySelector<HTMLButtonElement>('#sample-center')!.onclick = () =>
        void sample(canvas.clientWidth / 2, canvas.clientHeight / 2);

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
