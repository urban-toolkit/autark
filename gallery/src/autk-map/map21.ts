import { reprojectBounds } from '@urban-toolkit/autk-core';
import { onExampleDispose, runExample } from '../example';
import { buildingMap, LAYER } from './building-map';
import { resetLenses } from './lens-example';

void runExample(async () => {
    const { map } = await buildingMap();
    map.setView({ center: { longitude: -74.011, latitude: 40.707 }, pitch: 42, zoom: 15.7 });
    const bounds = reprojectBounds([-74.015, 40.705, -74.007, 40.709], 'EPSG:4326', map.workspaceCrs);
    map.lenses.set('block', { shape: { type: 'rectangle', bounds } });
    const mode = document.querySelector<HTMLSelectElement>('#mode')!;
    const help = {
        clip: 'Walls and roofs are clipped at the frame.',
        intersects: 'Include a building if any part touches the frame.',
        contains: 'Include a building if all its parts fit inside.',
        centroid: 'Test the area-weighted center of the roofs.',
    };
    const change = () => {
        const rule = mode.value as keyof typeof help;
        if (rule === 'clip') map.updateRenderInfo(LAYER, { lensId: 'block', lensMode: 'clip' });
        else map.updateRenderInfo(LAYER, { lensId: 'block', lensMode: 'feature', lensCriterion: rule });
        document.querySelector('#map-help')!.textContent = help[rule];
    };
    mode.disabled = false;
    mode.onchange = change;
    onExampleDispose(() => { mode.onchange = null; });
    change();
    resetLenses(map, () => {
        mode.value = 'intersects';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
    });
});
