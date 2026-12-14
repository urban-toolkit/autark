import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { linked } from '@urban-toolkit/autk-ui';
import { gridWorkspace, panelCard } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#grid-host')!;
    host.replaceChildren();

    // 1. Declarative grid: map spans 2 rows on the left; 1.35fr / 1fr stacked panels on the right
    const layout = gridWorkspace({
        columns: ['1.2fr', '1fr'],
        rows: ['1.35fr', '1fr'],
        areas: [
            'map scatter',
            'map histogram',
        ],
        slots: ['map', 'scatter', 'histogram'] as const,
    });

    const mapCard = panelCard({ title: 'Manhattan map', flush: true });
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mapCard.body.append(canvas);

    const scatterCard = panelCard({ title: 'Area vs. Perimeter (1.35fr)' });
    const histCard = panelCard({ title: 'Area distribution (1fr)' });

    layout.slots.map.append(mapCard.element);
    layout.slots.scatter.append(scatterCard.element);
    layout.slots.histogram.append(histCard.element);
    host.append(layout.element);

    // 2. Mount AutkMap and two AutkPlot instances sized to their respective grid slots
    const map = new AutkMap(canvas);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true });
    map.fitBounds();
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

    // 3. Link all three views with a single linked() channel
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
