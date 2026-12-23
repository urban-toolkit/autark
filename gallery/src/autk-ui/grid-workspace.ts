import type { AutkId } from '@urban-toolkit/autk-core';
import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { bindUrl, choices, custom, linked, numbers } from '@urban-toolkit/autk-ui';
import { gridLayout, panel } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { applyCameraPose, cameraParam, readCameraPose } from './camera-param';
import { brushFeatureIds, savedBrushExtent } from './brush-state';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

const indexList = custom<readonly number[]>(
    (raw) => (raw ? Object.freeze(raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 0)) : []),
    (ids) => (ids.length ? ids.join(',') : null),
);

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#grid-host')!;
    host.replaceChildren();

    // 1. Declarative grid: map spans 2 rows on the left; 1.35fr / 1fr stacked panels on the right
    const layout = gridLayout({
        columns: ['1.2fr', '1fr'],
        rows: ['1.35fr', '1fr'],
        areas: [
            'map scatter',
            'map histogram',
        ],
        slots: ['map', 'scatter', 'histogram'] as const,
    });

    const mapCard = panel({ title: 'Manhattan map', flush: true });
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mapCard.body.append(canvas);

    const scatterCard = panel({ title: 'Area vs. Perimeter (1.35fr)' });
    const histCard = panel({ title: 'Area distribution (1fr)' });

    layout.slots.map.append(mapCard.element);
    layout.slots.scatter.append(scatterCard.element);
    layout.slots.histogram.append(histCard.element);
    host.append(layout.element);

    // 2. Mount AutkMap and two AutkPlot instances sized to their respective grid slots
    const view = choices({
        cam: cameraParam(),
        brushed: brushFeatureIds,
        scatterBox: numbers(4, { digits: 8 }),
        histogramBox: numbers(2, { digits: 8 }),
        sBrush: numbers(4, { digits: 0 }),
        hBrush: numbers(2, { digits: 0 }),
        sel: indexList,
    });
    const unbindUrl = bindUrl(view, { part: 'hash' });

    const map = new AutkMap(canvas, { touchOrbit: 'twist' });
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true });
    if (view.value.cam) {
        const c = view.value.cam;
        applyCameraPose(map, c);
    } else {
        map.fitBounds();
    }
    map.draw();

    const scatter = new AutkPlot(scatterCard.body, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['shape_area', 'shape_leng'] },
        labels: { title: ' ' },
        margins: { top: 10, right: 14, bottom: 38, left: 52 },
        width: Math.max(240, scatterCard.body.clientWidth - 28),
        height: Math.max(180, scatterCard.body.clientHeight - 24),
        events: [PlotEvent.BRUSH],
    });

    const histogram = new AutkPlot(histCard.body, {
        type: 'barchart',
        collection,
        attributes: { axis: ['shape_area', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 8 } },
        labels: { title: ' ', axis: ['', 'Count'] },
        margins: { top: 10, right: 14, bottom: 56, left: 42 },
        width: Math.max(240, histCard.body.clientWidth - 28),
        height: Math.max(150, histCard.body.clientHeight - 24),
        events: [PlotEvent.BRUSH_X],
    });

    // 3. Link all three views and persist camera, brush rectangle, and selection in the URL hash
    const selection = linked<AutkId[]>({ initial: [] });
    const offMap = selection.connect('map', (ids) => {
        map.setSelection('neighborhoods', ids);
        map.draw();
    }, { replay: false });
    const offScatter = selection.connect('scatter', (ids) => scatter.setSelection(ids), { replay: false });
    const offHist = selection.connect('histogram', (ids) => histogram.setSelection(ids), { replay: false });

    const restoreSelection = () => {
        const { sBrush, hBrush, brushed, sel, scatterBox, histogramBox } = view.value;
        if (brushed !== null) {
            const ids = scatter.getFeatureIndex().idsAt(brushed);
            if (scatterBox) {
                scatter.setBrushExtent(savedBrushExtent(scatterBox), { selection: ids });
                selection.publish(ids, 'scatter');
            } else if (histogramBox) {
                histogram.setBrushExtent(savedBrushExtent(histogramBox), { selection: ids });
                selection.publish(ids, 'histogram');
            } else {
                selection.publish(ids);
            }
        } else if (sBrush) {
            scatter.setBrushExtent({ pixels: { x: [sBrush[0], sBrush[2]], y: [sBrush[1], sBrush[3]] } });
            selection.publish(scatter.selection, 'scatter');
        } else if (hBrush) {
            histogram.setBrushExtent({ pixels: { x: [hBrush[0], hBrush[1]] } });
            selection.publish(histogram.selection, 'histogram');
        } else {
            scatter.setBrushExtent(null);
            histogram.setBrushExtent(null);
            selection.publish(scatter.getFeatureIndex().idsAt(sel));
        }
    };
    restoreSelection();

    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
    });
    map.events.on(MapEvent.CLICK, ({ selection: ids }) => {
        selection.publish(ids, 'map');
        view.update({ sel: map.getFeatureIndex('neighborhoods').positionsOf(ids), sBrush: null, hBrush: null, brushed: null, scatterBox: null, histogramBox: null }, { history: 'push', source: 'view' });
    });
    scatter.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase !== 'end') return;
        selection.publish(e.selection, 'scatter');
        const { x, y } = e.extent?.normalized ?? {};
        view.update(
            { sBrush: null, hBrush: null, scatterBox: x && y ? [x[0], y[0], x[1], y[1]] : null, histogramBox: null, brushed: e.extent ? scatter.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'view' },
        );
    });
    histogram.events.on(PlotEvent.BRUSH_X, (e) => {
        if (e.phase !== 'end') return;
        selection.publish(e.selection, 'histogram');
        const x = e.extent?.normalized?.x;
        view.update(
            { sBrush: null, hBrush: null, scatterBox: null, histogramBox: x ?? null, brushed: e.extent ? scatter.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'view' },
        );
    });

    const offView = view.onChange((next, prev, opts) => {
        if (opts.source !== 'map' && next.cam !== prev.cam) {
            if (next.cam) applyCameraPose(map, next.cam);
            else map.fitBounds();
            map.draw();
        }
        if (opts.source !== 'view' && (next.brushed !== prev.brushed || next.scatterBox !== prev.scatterBox || next.histogramBox !== prev.histogramBox || next.sel !== prev.sel || next.sBrush !== prev.sBrush || next.hBrush !== prev.hBrush)) {
            restoreSelection();
        }
    });

    onExampleDispose(() => {
        offView();
        unbindUrl();
        offMap();
        offScatter();
        offHist();
        mapCard.dispose();
        scatterCard.dispose();
        histCard.dispose();
        layout.dispose();
        scatter.destroy();
        histogram.destroy();
        map.destroy();
    });
}

void runExample(main);
