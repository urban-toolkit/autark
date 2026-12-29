import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choices } from '@urban-toolkit/autk-ui';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement) {
    const responsive = [{ below: 700, areas: ['map', 'scatter', 'histogram'],
        columns: ['minmax(0, 1fr)'], rows: ['350px', '280px', '304px'] }];
    // Example focus
    const layout = ui.gridLayout({
        areas: ['map scatter', 'map histogram'], columns: ['1.2fr', '1fr'],
        slots: ['map', 'scatter', 'histogram'], rows: ['280px', '304px'], responsive,
    });
    // End focus
    const map = ui.panel({ flush: true });
    map.body.append(canvas);
    layout.slots.map.append(map.element);
    layout.slots.scatter.append(scatter);
    layout.slots.histogram.append(histogram);
    layout.element.style.height = 'auto';
    host.append(layout.element);
    onExampleDispose(() => { map.dispose(); layout.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';
import { bindUrl, cameraParam } from '@urban-toolkit/autk-ui';
import { applyCameraPose, readCameraPose } from './camera-param';
import { MapEvent } from '@urban-toolkit/autk-map';
void runExample(async () => {
    const map = await mountCharts(arrange);
    const state = choices({ cam: cameraParam() });
    onExampleDispose(bindUrl(state, { part: 'hash' }));
    if (state.value.cam) applyCameraPose(map, state.value.cam);
    map.events.on(MapEvent.CAMERA, e => {
        if (e.phase === 'end' && e.source === 'pointer') state.set('cam', readCameraPose(map), { history: 'replace' });
    });
});
