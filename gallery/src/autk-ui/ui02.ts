import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import type { AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { choices, numbers, flag, bindUrl, linked } from '@urban-toolkit/autk-ui';
import { applyCameraPose, cameraParam, readCameraPose } from './camera-param';
import { neighborhoodSelection, savedBrushExtent } from './brush-state';
function link(host: HTMLElement, map: AutkMap, plot: AutkPlot, collection: import('geojson').FeatureCollection) {
    const saved = neighborhoodSelection(collection);
    const view = choices({ cam: cameraParam(), brushed: saved.brushed, sel: saved.selected,
        box: numbers(4, { digits: 8 }), brush: numbers(4, { digits: 0 }), hideLayer: flag() });
    onExampleDispose(bindUrl(view, { part: 'hash' }));
    // Example focus
    const selected = linked<AutkId[]>({ initial: [] });
    selected.connect('plot', ids => plot.setSelection(ids));
    selected.connect('map', ids => map.setSelection('neighborhoods', ids));
    // End focus
    const clear = ui.button({ label: 'Clear selection', onClick: () => {
        view.update({ brushed: null, box: null, brush: null, sel: [] }, { history: 'push' });
    } });
    host.append(clear.element);
    onExampleDispose(clear.dispose);
    selected.connect('clear', ids => { clear.element.disabled = !ids.length; });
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
        selected.publish([...plot.selection], 'plot');
        if (brush || (brushed && box)) clear.element.disabled = false;
    }
    restore(true);
    map.events.on(MapEvent.CAMERA, e => {
        if (e.phase === 'end' && e.source === 'pointer') view.set('cam', readCameraPose(map), { source: 'camera', history: 'replace' });
    });
    map.events.on(MapEvent.LAYER_VISIBILITY, ({ layerId, visible }) => {
        if (layerId === 'neighborhoods') view.set('hideLayer', !visible, { history: 'push', source: 'layer' });
    });
    map.events.on(MapEvent.CLICK, e => {
        if (e.kind !== 'feature') return;
        selected.publish(e.selection, 'map');
        view.update({ sel: e.selection, brushed: null, brush: null, box: null }, { source: 'map', history: 'push' });
    });
    plot.events.on(PlotEvent.BRUSH, e => {
        selected.publish(e.selection, 'plot');
        clear.element.disabled = !e.extent && !e.selection.length;
        if (e.phase !== 'end') return;
        const { x, y } = e.extent?.normalized ?? {};
        view.update({ brushed: e.extent ? e.selection : null, box: x && y ? [x[0], y[0], x[1], y[1]] : null,
            brush: null, sel: [] }, { source: 'plot', history: 'push' });
    });
    onExampleDispose(view.onChange((_, __, { source }) => {
        if (source === 'plot' || source === 'camera' || source === 'layer' || source === 'map') return;
        restore(source === 'url');
    }));
}

// Gallery
import { pairedViews } from './paired-views';
import { neighborhoodPlot } from '../autk-plot/neighborhood-plot';
void runExample(async () => {
    pairedViews();
    const { map, plot, collection } = await neighborhoodPlot(true);
    link(document.getElementById('tools')!, map, plot, collection);
});
