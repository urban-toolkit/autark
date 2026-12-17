import type { AutkId } from '@urban-toolkit/autk-core';
import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { bindUrl, choice, choices, custom, linked, numbers } from '@urban-toolkit/autk-ui';
import { gridLayout, panel, tabs } from '@urban-toolkit/autk-ui/dom';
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

    const host = document.querySelector<HTMLElement>('#split-host')!;
    host.replaceChildren();

    const uiState = choices({
        chart: choice(['scatter', 'histogram'], 'scatter'),
        cam: cameraParam(),
        brushed: brushFeatureIds,
        scatterBox: numbers(4, { digits: 8 }),
        histogramBox: numbers(2, { digits: 8 }),
        sBrush: numbers(4, { digits: 0 }),
        hBrush: numbers(2, { digits: 0 }),
        sel: indexList,
    });
    const unbindUrl = bindUrl(uiState, { part: 'hash' });

    // 1. Two-column grid layout: AutkMap on the left, tabbed AutkPlot views on the right
    const workspace = gridLayout({
        columns: 'minmax(0, 1.1fr) minmax(320px, 1fr)',
        areas: ['map monitor'],
        slots: ['map', 'monitor'] as const,
    });

    const mapCard = panel({ title: 'Manhattan map', flush: true });
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mapCard.body.append(canvas);

    const monitorCard = panel({ title: 'Linked charts (try ArrowLeft / ArrowRight)' });
    const chartTabs = tabs(uiState, 'chart', {
        label: 'Chart views',
        text: (k) => (k === 'scatter' ? 'Scatterplot' : 'Area histogram'),
    });
    monitorCard.body.append(chartTabs.element);

    workspace.slots.map.append(mapCard.element);
    workspace.slots.monitor.append(monitorCard.element);
    host.append(workspace.element);

    // 2. Mount real AutkMap and two AutkPlot instances sized to fill their card bodies
    const map = new AutkMap(canvas);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true });
    if (uiState.value.cam) {
        const c = uiState.value.cam;
        applyCameraPose(map, c);
    } else {
        map.fitBounds();
    }
    map.draw();

    const activePanel = uiState.value.chart === 'histogram' ? chartTabs.panels.histogram : chartTabs.panels.scatter;
    const plotWidth = Math.max(260, activePanel.clientWidth || monitorCard.body.clientWidth - 28);
    const plotHeight = Math.max(320, activePanel.clientHeight || monitorCard.body.clientHeight - 64);
    const scatter = new AutkPlot(chartTabs.panels.scatter, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['shape_area', 'shape_leng'] },
        labels: { title: ' ' },
        margins: { top: 14, right: 16, bottom: 42, left: 52 },
        width: plotWidth,
        height: plotHeight,
        events: [PlotEvent.BRUSH],
    });
    const histogram = new AutkPlot(chartTabs.panels.histogram, {
        type: 'barchart',
        collection,
        attributes: { axis: ['shape_area', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 8 } },
        labels: { title: ' ' },
        margins: { top: 14, right: 16, bottom: 42, left: 46 },
        width: plotWidth,
        height: plotHeight,
        events: [PlotEvent.BRUSH_X],
    });

    // 3. Keep the map, both tabbed charts, and URL hash in sync
    const selection = linked<AutkId[]>({ initial: [] });
    const offMap = selection.connect('map', (ids) => {
        map.setSelection('neighborhoods', ids);
        map.draw();
    }, { replay: false });
    const offScatter = selection.connect('scatter', (ids) => scatter.setSelection(ids), { replay: false });
    const offHist = selection.connect('histogram', (ids) => histogram.setSelection(ids), { replay: false });

    const restoreSelection = () => {
        const { sBrush, hBrush, brushed, sel, scatterBox, histogramBox } = uiState.value;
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
            const ids = scatter.selection.length ? scatter.selection : scatter.getFeatureIndex().idsAt(sel);
            selection.publish(ids, 'scatter');
        } else if (hBrush) {
            histogram.setBrushExtent({ pixels: { x: [hBrush[0], hBrush[1]] } });
            const ids = histogram.selection.length ? histogram.selection : scatter.getFeatureIndex().idsAt(sel);
            selection.publish(ids, 'histogram');
        } else {
            scatter.setBrushExtent(null);
            histogram.setBrushExtent(null);
            selection.publish(scatter.getFeatureIndex().idsAt(sel));
        }
    };
    restoreSelection();

    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        uiState.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
    });
    map.events.on(MapEvent.CLICK, ({ selection: ids }) => {
        selection.publish(ids, 'map');
        uiState.update({ sel: map.getFeatureIndex('neighborhoods').positionsOf(ids), sBrush: null, hBrush: null, brushed: null, scatterBox: null, histogramBox: null }, { history: 'push', source: 'view' });
    });
    scatter.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase !== 'end') return;
        selection.publish(e.selection, 'scatter');
        const { x, y } = e.extent?.normalized ?? {};
        uiState.update(
            { sBrush: null, hBrush: null, scatterBox: x && y ? [x[0], y[0], x[1], y[1]] : null, histogramBox: null, brushed: e.extent ? scatter.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'view' },
        );
    });
    histogram.events.on(PlotEvent.BRUSH_X, (e) => {
        if (e.phase !== 'end') return;
        selection.publish(e.selection, 'histogram');
        const x = e.extent?.normalized?.x;
        uiState.update(
            { sBrush: null, hBrush: null, scatterBox: null, histogramBox: x ?? null, brushed: e.extent ? scatter.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'view' },
        );
    });

    const offState = uiState.onChange((next, prev, opts) => {
        if (opts.source !== 'map' && next.cam !== prev.cam) {
            if (next.cam) applyCameraPose(map, next.cam);
            else map.fitBounds();
            map.draw();
        }
        if (opts.source !== 'view' && (next.brushed !== prev.brushed || next.scatterBox !== prev.scatterBox || next.histogramBox !== prev.histogramBox || next.sel !== prev.sel || next.sBrush !== prev.sBrush || next.hBrush !== prev.hBrush)) {
            restoreSelection();
        } else if (next.chart !== prev.chart) {
            if (next.chart === 'scatter' && next.sBrush) {
                scatter.setBrushExtent({ pixels: { x: [next.sBrush[0], next.sBrush[2]], y: [next.sBrush[1], next.sBrush[3]] } });
            } else if (next.chart === 'histogram' && next.hBrush) {
                histogram.setBrushExtent({ pixels: { x: [next.hBrush[0], next.hBrush[1]] } });
            }
        }
    });

    onExampleDispose(() => {
        offState();
        unbindUrl();
        offMap();
        offScatter();
        offHist();
        chartTabs.dispose();
        mapCard.dispose();
        monitorCard.dispose();
        workspace.dispose();
        scatter.destroy();
        histogram.destroy();
        map.destroy();
    });
}

void runExample(main);
