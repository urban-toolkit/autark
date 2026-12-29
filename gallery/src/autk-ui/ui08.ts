import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { choices, numbers, flag, bindUrl } from '@urban-toolkit/autk-ui';
import { applyCameraPose, cameraParam, readCameraPose } from './camera-param';
import { neighborhoodSelection, savedBrushExtent } from './brush-state';
function link(host: HTMLElement, map: AutkMap, plot: AutkPlot, collection: import('geojson').FeatureCollection) {
    // Example focus
    const saved = neighborhoodSelection(collection);
    const view = choices({ cam: cameraParam(), brushed: saved.brushed, sel: saved.selected,
        box: numbers(4, { digits: 8 }), brush: numbers(4, { digits: 0 }), hideLayer: flag() });
    onExampleDispose(bindUrl(view, { part: 'hash' }));
    // End focus
    const reset = ui.button({ label: 'Reset view', onClick: () => view.update({
        cam: null, brushed: null, sel: [], box: null, brush: null, hideLayer: false,
    }, { history: 'push' }) });
    const status = document.createElement('output');
    host.append(reset.element, status);
    onExampleDispose(reset.dispose);
    function restore(camera: boolean) {
        const { brushed, box, brush, sel, hideLayer, cam } = view.value;
        map.updateRenderInfo('neighborhoods', { isSkip: hideLayer });
        if (camera) {
            if (cam) applyCameraPose(map, cam);
            else map.fitBounds();
        }
        if (brushed !== null && box) plot.setBrushExtent(savedBrushExtent(box), { selection: [...brushed] });
        else if (brush) plot.setBrushExtent({ pixels: { x: [brush[0], brush[2]], y: [brush[1], brush[3]] } });
        else plot.setSelection([...(brushed ?? sel)]);
        map.setSelection('neighborhoods', plot.selection);
        status.value = plot.selection.length + ' selected';
    }
    restore(true);
    map.events.on(MapEvent.CAMERA, e => {
        if (e.phase === 'end' && e.source === 'pointer') view.set('cam', readCameraPose(map), { source: 'camera', history: 'replace' });
    });
    map.events.on(MapEvent.LAYER_VISIBILITY, ({ layerId, visible }) => {
        if (layerId === 'neighborhoods') view.set('hideLayer', !visible, { history: 'push', source: 'layer' });
    });
    map.events.on(MapEvent.CLICK, e => {
        if (e.kind === 'feature') view.update({ sel: e.selection, brushed: null, brush: null, box: null }, { source: 'map', history: 'push' });
    });
    plot.events.on(PlotEvent.BRUSH, e => {
        map.setSelection('neighborhoods', e.selection);
        status.value = e.selection.length + ' selected';
        if (e.phase !== 'end') return;
        const { x, y } = e.extent?.normalized ?? {};
        view.update({ brushed: e.extent ? e.selection : null, box: x && y ? [x[0], y[0], x[1], y[1]] : null,
            brush: null, sel: [] }, { source: 'plot', history: 'push' });
    });
    onExampleDispose(view.onChange((_, __, { source }) => {
        if (source === 'plot' || source === 'camera' || source === 'layer') return;
        restore(source !== 'map');
    }));
}

// Gallery
import { neighborhoodPlot } from '../autk-plot/neighborhood-plot';
void runExample(async () => {
    const { map, plot, collection } = await neighborhoodPlot(true);
    link(document.getElementById('tools')!, map, plot, collection);
});
