import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choices } from '@urban-toolkit/autk-ui';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement, header: HTMLElement) {
    const map = ui.panel({ flush: true });
    // Let the chart stack set the row height independently of the canvas aspect ratio.
    map.body.style.contain = 'size';
    map.body.append(canvas);
    const charts = [scatter, histogram].map(plot => {
        const chart = ui.panel({ flush: true });
        chart.body.append(plot);
        onExampleDispose(chart.dispose);
        return chart;
    });
    const preferences = ui.contentSizes({ sizeKey: 'gallery.ui22.charts' });
    const plots = {
        content: ui.stack(charts, { sizes: ['280px', '304px'] }), label: 'Chart width', resizable: true,
        minSize: 350, initialSize: preferences.width() ?? 440, onSizeChange: preferences.saveWidth,
    };
    const responsive = [{
        below: 700, areas: ['map', '.', 'charts'], rows: ['350px', '12px', 'auto'],
        regions: { charts: { resizable: false } },
    }];
    // Example focus
    const layout = ui.gridLayout({
        areas: ['map charts'], columns: ['1fr', '440px'], rows: ['auto'], gapPx: 0, responsive,
        regions: { map: { content: map, minSize: 280 }, charts: plots },
    });
    // End focus
    host.append(layout.element);
    const trigger = ui.button({ label: 'About these measurements', onClick: () => hint.toggle() });
    const hint = ui.popover({ anchor: trigger.element, title: 'Measurements', topLayer: true });
    hint.body.textContent = 'NYC Planning measures area and perimeter in State Plane coordinates. Area is in square kilometers and perimeter in kilometers.';
    header.append(trigger.element, hint.element);
    onExampleDispose(() => { hint.dispose(); trigger.dispose(); map.dispose(); layout.dispose(); });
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
