import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { bindUrl, cameraParam, choice, choices, omitDefault } from '@urban-toolkit/autk-ui';

function share(host: HTMLElement) {
    const view = choices({
        band: omitDefault(choice(['0', '1', '2', '3'], '2')),
        palette: omitDefault(choice(['viridis', 'magma'], 'viridis')),
        cam: cameraParam(),
    });
    // Example focus
    const unbind = bindUrl(view, { part: 'hash' });
    // End focus
    const names = ['B02 · Blue', 'B03 · Green', 'B04 · Red', 'B08 · Near infrared'];
    const band = ui.select(view, 'band', { label: 'Band', history: 'push', text: key => names[Number(key)] });
    const palette = ui.segmented(view, 'palette', { label: 'Palette', history: 'push',
        text: key => key === 'magma' ? 'Magma' : 'Viridis' });
    host.append(band.element, palette.element);
    onExampleDispose(() => { unbind(); band.dispose(); palette.dispose(); });
    return view;
}

// Gallery
import { satellite } from '../autk-map/satellite';
import { MapEvent } from '@urban-toolkit/autk-map';
import { applyCameraPose, readCameraPose } from './camera-param';
void runExample(async () => {
    const controls = document.getElementById('tools')!;
    const view = share(controls);
    controls.inert = true;
    const { map, applyBand, applyPalette } = await satellite(() => view.value);
    const initial = readCameraPose(map);
    if (view.value.cam) applyCameraPose(map, view.value.cam);
    map.events.on(MapEvent.CAMERA, e => {
        if (e.phase === 'end' && e.source === 'pointer') view.set('cam', readCameraPose(map), { history: 'replace' });
    });
    onExampleDispose(view.onChange((next, prev, { source }) => {
        if (next.band !== prev.band) applyBand();
        if (next.palette !== prev.palette) applyPalette();
        if (source === 'url') applyCameraPose(map, next.cam ?? initial);
    }));
    controls.inert = false;
});
