import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { linked } from '@urban-toolkit/autk-ui';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    map.fitBounds();
    map.draw();

    const body = document.querySelector<HTMLElement>('#plotBody')!;
    body.replaceChildren();
    const plot = new AutkPlot(body, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['shape_area', 'shape_leng'] },
        labels: { title: ' ' },
        margins: { top: 14, right: 16, bottom: 42, left: 54 },
        width: Math.max(280, body.clientWidth - 32),
        height: 430,
        events: [PlotEvent.BRUSH, PlotEvent.HOVER],
    });

    const status = document.querySelector<HTMLElement>('#selectionStatus')!;
    const clearBtn = document.querySelector<HTMLButtonElement>('#clearSelection')!;

    // 1. One shared channel for selection, one for hover (skipping repeated values)
    const selection = linked<number[]>({ initial: [] });
    const hover = linked<number[]>({
        initial: [],
        equals: (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
    });

    const offMapSel = selection.connect('map', (ids) => map.setSelection('neighborhoods', ids), { replay: false });
    const offPlotSel = selection.connect('plot', (ids) => plot.setSelection(ids), { replay: false });
    const offStatus = selection.connect('status', (ids) => {
        status.textContent = `${ids.length} selected`;
    });

    const offMapHover = hover.connect('map', (ids) => map.setHover('neighborhoods', ids), { replay: false });
    const offPlotHover = hover.connect('plot', (ids) => plot.setHover(ids), { replay: false });

    // 2. Each view only publishes to the channel with its own name
    map.events.on(MapEvent.CLICK, ({ selection: ids }) => selection.publish(ids, 'map'));
    map.events.on(MapEvent.HOVER, ({ selection: ids, source }) => {
        if (source === 'pointer') hover.publish(ids, 'map');
    });
    plot.events.on(PlotEvent.BRUSH, ({ selection: ids }) => selection.publish(ids, 'plot'));
    plot.events.on(PlotEvent.HOVER, ({ selection: ids }) => hover.publish(ids, 'plot'));

    // Publishing with no source notifies every connected view
    clearBtn.onclick = () => selection.publish([]);

    onExampleDispose(() => {
        offMapSel();
        offPlotSel();
        offStatus();
        offMapHover();
        offPlotHover();
        plot.destroy();
        map.destroy();
    });
}

void runExample(main);
