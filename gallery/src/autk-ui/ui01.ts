import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { bindUrl, choice, choices, omitDefault } from '@urban-toolkit/autk-ui';
import { segmented, select } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { applyCameraPose, cameraParam, readCameraPose } from './camera-param';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    // 1. Declare map settings and camera once and bind them to the URL hash
    const view = choices({
        style: omitDefault(choice(['light', 'dark', 'osm'], 'light')),
        palette: omitDefault(choice(['blues', 'reds'], 'blues')),
        cam: cameraParam(),
    });
    const unbindUrl = bindUrl(view, { part: 'hash' });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!, { showUi: { legend: true } });
    map.style.setPredefinedStyle(view.value.style);
    await map.init();
    map.loadCollection('neighborhoods', { collection, property: 'properties.shape_area' });
    map.updateColorMap('neighborhoods', {
        colorMap: { interpolator: view.value.palette === 'reds' ? ColorMapInterpolator.SEQ_REDS : ColorMapInterpolator.SEQ_BLUES },
    });
    map.updateRenderInfo('neighborhoods', { isColorMap: true });
    if (view.value.cam) {
        const c = view.value.cam;
        applyCameraPose(map, c);
    } else {
        map.fitBounds();
    }
    map.draw();

    // 2. Drive the map from one state listener (including Back/Forward restores)
    const host = document.querySelector<HTMLElement>('#controls-host')!;
    host.replaceChildren();

    const styleLabel = document.createElement('p');
    styleLabel.className = 'ui-demo-label';
    styleLabel.textContent = 'Map style (pushes history)';
    const styleControl = segmented(view, 'style', {
        label: 'Map style',
        text: (s) => ({ light: 'Light', dark: 'Dark', osm: 'OSM' })[s],
        history: 'push',
    });

    const paletteLabel = document.createElement('p');
    paletteLabel.className = 'ui-demo-label';
    paletteLabel.textContent = 'Color scale (pushes history)';
    const paletteControl = select(view, 'palette', {
        label: 'Color scale',
        text: (p) => (p === 'blues' ? 'Blues' : 'Reds'),
        history: 'push',
    });

    const urlLabel = document.createElement('p');
    urlLabel.className = 'ui-demo-label';
    urlLabel.textContent = 'Current URL hash (try Back / Forward)';
    const urlBox = document.createElement('pre');
    urlBox.className = 'ui-code-box';

    host.append(styleLabel, styleControl.element, paletteLabel, paletteControl.element, urlLabel, urlBox);

    const syncUrlPreview = () => {
        const params = view.params().toString();
        urlBox.textContent = params ? `#${params}` : '(defaults — clean URL)';
    };
    syncUrlPreview();

    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
    });

    const offView = view.onChange((next, prev, opts) => {
        if (next.style !== prev.style) map.style.setPredefinedStyle(next.style);
        if (next.palette !== prev.palette) {
            map.updateColorMap('neighborhoods', {
                colorMap: { interpolator: next.palette === 'reds' ? ColorMapInterpolator.SEQ_REDS : ColorMapInterpolator.SEQ_BLUES },
            });
        }
        if (opts.source !== 'map' && next.cam !== prev.cam) {
            if (next.cam) {
                const c = next.cam;
                applyCameraPose(map, c);
            } else {
                map.fitBounds();
            }
        }
        map.draw();
        syncUrlPreview();
    });

    onExampleDispose(() => {
        offView();
        unbindUrl();
        styleControl.dispose();
        paletteControl.dispose();
        map.destroy();
    });
}

void runExample(main);
