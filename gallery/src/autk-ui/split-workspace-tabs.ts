import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { choice, choices, linked } from '@urban-toolkit/autk-ui';
import { panelCard, splitWorkspace, tabs } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#split-host')!;
    host.replaceChildren();

    const uiState = choices({
        chart: choice(['scatter', 'histogram'], 'scatter'),
    });

    // 1. Two-column workspace: AutkMap on the left, tabbed AutkPlot views on the right
    const workspace = splitWorkspace({ columns: 'minmax(0, 1.1fr) minmax(320px, 1fr)' });

    const mapCard = panelCard({ title: 'Manhattan map', flush: true });
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mapCard.body.append(canvas);

    const monitorCard = panelCard({ title: 'Linked charts (try ArrowLeft / ArrowRight)' });
    const chartTabs = tabs(uiState, 'chart', {
        label: 'Chart views',
        text: (k) => (k === 'scatter' ? 'Scatterplot' : 'Area histogram'),
    });
    monitorCard.body.append(chartTabs.element);

    workspace.mapColumn.append(mapCard.element);
    workspace.monitorColumn.append(monitorCard.element);
    host.append(workspace.element);

    // 2. Mount real AutkMap and two AutkPlot instances sized to fill their card bodies
    const map = new AutkMap(canvas);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true });
    map.fitBounds();
    map.draw();

    const plotWidth = Math.max(260, chartTabs.panels.scatter.clientWidth);
    const plotHeight = Math.max(320, chartTabs.panels.scatter.clientHeight);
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

    // 3. Keep the map and both tabbed charts in sync via linked()
    const selection = linked<number[]>({ initial: [] });
    const offMap = selection.connect('map', (ids) => map.setSelection('neighborhoods', ids), { replay: false });
    const offScatter = selection.connect('scatter', (ids) => scatter.setSelection(ids), { replay: false });
    const offHist = selection.connect('histogram', (ids) => histogram.setSelection(ids), { replay: false });

    map.events.on(MapEvent.CLICK, ({ selection: ids }) => selection.publish(ids, 'map'));
    scatter.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase === 'end') selection.publish(e.selection, 'scatter');
    });
    histogram.events.on(PlotEvent.BRUSH_X, (e) => {
        if (e.phase === 'end') selection.publish(e.selection, 'histogram');
    });

    onExampleDispose(() => {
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
