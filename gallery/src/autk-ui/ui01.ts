import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { bindUrl, cameraParam, choice, choices, decimal, omitDefault } from '@urban-toolkit/autk-ui';

function share(host: HTMLElement) {
    const view = choices({
        band: omitDefault(choice(['0', '1', '2', '3'], '2')),
        palette: omitDefault(choice(['viridis', 'magma'], 'viridis')),
        opacity: omitDefault(decimal({ min: 0, max: 1, fallback: 0.85 })),
        cam: cameraParam(),
    });
    // Example focus
    const unbind = bindUrl(view, { part: 'hash' });
    // End focus
    const names = ['B02 · Blue', 'B03 · Green', 'B04 · Red', 'B08 · Near infrared'];
    const band = ui.select(view, 'band', { label: 'Band', history: 'push', text: key => names[Number(key)] });
    const palette = ui.segmented(view, 'palette', { label: 'Palette', history: 'push',
        text: key => key === 'magma' ? 'Magma' : 'Viridis' });
    const opacity = ui.rangeSlider(view, 'opacity', {
        label: 'Image opacity', min: 0, max: 1, step: 0.01, format: value => Math.round(value * 100) + '%',
    });
    const toolbar = ui.toolbar({
        label: 'Satellite image controls', items: [band, palette, opacity],
    });
    host.append(toolbar.element);
    onExampleDispose(() => {
        unbind();
        for (const item of [toolbar, band, palette, opacity]) item.dispose();
    });
    return view;
}

// Gallery
import { satelliteLayout } from './map-layout';
import { satellite } from '../autk-map/satellite';
import { MapEvent } from '@urban-toolkit/autk-map';
import { applyCameraPose, readCameraPose } from './camera-param';
void runExample(async () => {
    const controls = satelliteLayout().slots.topCenter;
    controls.inert = true;
    const view = share(controls);
    const { map, layer, applyBand, applyPalette } = await satellite(() => view.value, ([lon, lat], value) => {
        const location = `${lat.toFixed(5)}° N · ${Math.abs(lon).toFixed(5)}° W`;
        return location + ' · ' + (value === null ? 'No data' : value + ' DN');
    });
    map.updateRenderInfo(layer, { opacity: view.value.opacity });
    const initial = readCameraPose(map);
    if (view.value.cam) applyCameraPose(map, view.value.cam);
    map.events.on(MapEvent.CAMERA, e => {
        if (e.phase === 'end' && e.source === 'pointer') view.set('cam', readCameraPose(map), { history: 'replace' });
    });
    onExampleDispose(view.onChange((next, prev, { source }) => {
        if (next.band !== prev.band) applyBand();
        if (next.palette !== prev.palette) applyPalette();
        if (next.opacity !== prev.opacity) map.updateRenderInfo(layer, { opacity: next.opacity });
        if (source === 'url') applyCameraPose(map, next.cam ?? initial);
    }));
    controls.inert = false;
});
