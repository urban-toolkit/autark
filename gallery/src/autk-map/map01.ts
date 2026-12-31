import { AutkMap } from '@urban-toolkit/autk-map';
import { datasets } from './neighborhood-layers';
import { exampleVariant, onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as any).env.BASE_URL;

async function main(): Promise<void> {
    const geometry = exampleVariant('Geometry', { polygons: 'Neighborhood polygons', lines: 'Neighborhood boundaries', points: 'Neighborhood centers' });
    const { file, layer, label, type, tune } = datasets[geometry]!;
    document.querySelector('#map-title')!.textContent = label;

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!, { showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    const response = await fetch(`${BASE_URL}data/${file}`);
    if (!response.ok) throw new Error(`Could not load ${file}: HTTP ${response.status}`);

    map.loadCollection(layer, { collection: await response.json(), ...(type ? { type } : {}) });
    // Widths and sizes are map units, so they stay visible at the full-city view.
    if (tune === 'width') map.updateRenderInfo(layer, { polylinesWidth: 120 });
    if (tune === 'size') map.updateRenderInfo(layer, { pointSize: 160 });
    map.fitBounds();
    map.draw();
}
void runExample(main);
