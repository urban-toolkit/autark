import type { AutkId } from '@urban-toolkit/autk-core';
import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { bindUrl, choices, custom, linked, numbers } from '@urban-toolkit/autk-ui';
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

    const view = choices({
        cam: cameraParam(),
        brushed: brushFeatureIds,
        box: numbers(4, { digits: 8 }),
        brush: numbers(4, { digits: 0 }),
        sel: indexList,
    });
    const unbindUrl = bindUrl(view, { part: 'hash' });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.updateRenderInfo('neighborhoods', { isClick: true, isHover: true });
    if (view.value.cam) {
        const c = view.value.cam;
        applyCameraPose(map, c);
    } else {
        map.fitBounds();
    }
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
    const selection = linked<AutkId[]>({ initial: [] });
    const hover = linked<AutkId[]>({
        initial: [],
        equals: (a, b) => a.length === b.length && a.every((v, i) => v === b[i]),
    });

    const offMapSel = selection.connect('map', (ids) => {
        map.setSelection('neighborhoods', ids);
        map.draw();
    }, { replay: false });
    const offPlotSel = selection.connect('plot', (ids) => plot.setSelection(ids), { replay: false });
    const offStatus = selection.connect('status', (ids) => {
        status.textContent = `${ids.length} selected`;
    });

    const offMapHover = hover.connect('map', (ids) => map.setHover('neighborhoods', ids), { replay: false });
    const offPlotHover = hover.connect('plot', (ids) => plot.setHover(ids), { replay: false });

    const restoreSelectionFromView = () => {
        const { brush, brushed, box, sel } = view.value;
        if (brushed !== null) {
            const ids = plot.getFeatureIndex().idsAt(brushed);
            if (box) {
                plot.setBrushExtent(savedBrushExtent(box), { selection: ids });
                selection.publish(ids, 'plot');
            } else {
                selection.publish(ids);
            }
        } else if (brush) {
            plot.setBrushExtent({ pixels: { x: [brush[0], brush[2]], y: [brush[1], brush[3]] } });
            selection.publish(plot.selection, 'plot');
        } else {
            plot.setBrushExtent(null);
            selection.publish(plot.getFeatureIndex().idsAt(sel));
        }
    };
    restoreSelectionFromView();

    // 2. Each view publishes to the channel with its own name and persists to the URL
    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
    });
    map.events.on(MapEvent.CLICK, ({ selection: ids }) => {
        selection.publish(ids, 'map');
        view.update({ sel: map.getFeatureIndex('neighborhoods').positionsOf(ids), brush: null, brushed: null, box: null }, { history: 'push', source: 'map' });
    });
    map.events.on(MapEvent.HOVER, ({ selection: ids, source }) => {
        if (source === 'pointer') hover.publish(ids, 'map');
    });
    plot.events.on(PlotEvent.BRUSH, (e) => {
        selection.publish(e.selection, 'plot');
        if (e.phase !== 'end') return;
        const { x, y } = e.extent?.normalized ?? {};
        view.update(
            { brush: null, box: x && y ? [x[0], y[0], x[1], y[1]] : null, brushed: e.extent ? plot.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'plot' },
        );
    });
    plot.events.on(PlotEvent.HOVER, ({ selection: ids }) => hover.publish(ids, 'plot'));

    const offView = view.onChange((next, prev, opts) => {
        if (opts.source !== 'map' && next.cam !== prev.cam) {
            if (next.cam) applyCameraPose(map, next.cam);
            else map.fitBounds();
            map.draw();
        }
        if (opts.source !== 'map' && opts.source !== 'plot') {
            restoreSelectionFromView();
        }
    });

    // Clearing updates state and notifies every connected view
    clearBtn.onclick = () => {
        view.update({ brush: null, brushed: null, box: null, sel: [] }, { history: 'push', source: 'clear' });
    };

    onExampleDispose(() => {
        offView();
        unbindUrl();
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
