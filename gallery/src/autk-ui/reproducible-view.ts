import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { bindUrl, choices, custom, flag, numbers } from '@urban-toolkit/autk-ui';
import { bar, gridLayout, panel } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { applyCameraPose, cameraParam, readCameraPose } from './camera-param';
import { brushFeatureIds, savedBrushExtent } from './brush-state';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

const indexList = custom<readonly number[]>(
    (raw) => {
        if (!raw) return [];
        const ids = raw
            .split(',')
            .map((part) => Number(part))
            .filter((n) => Number.isInteger(n) && n >= 0);
        return Object.freeze(Array.from(new Set(ids)));
    },
    (ids) => (ids.length ? ids.join(',') : null),
);

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#repro-host')!;
    host.replaceChildren();

    // 1. One typed view model for camera, brush rectangle, map selection, and layer visibility
    const view = choices({
        cam: cameraParam(),
        brushed: brushFeatureIds,
        box: numbers(4, { digits: 8 }),
        brush: numbers(4, { digits: 0 }),
        sel: indexList,
        hideLayer: flag(),
    });
    const unbind = bindUrl(view, { part: 'hash' });

    // 2. Top status bar showing the live URL hash + Reset button
    const urlReadout = document.createElement('code');
    urlReadout.style.fontSize = 'var(--autk-text-xs)';
    urlReadout.style.color = 'var(--autk-ink-secondary)';
    urlReadout.style.overflow = 'hidden';
    urlReadout.style.textOverflow = 'ellipsis';
    urlReadout.style.whiteSpace = 'nowrap';
    urlReadout.style.flex = '1';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'autk-btn';
    resetBtn.textContent = 'Reset view';

    const topBar = bar({ ariaLabel: 'Shareable state', items: [urlReadout] });
    topBar.element.style.width = '100%';
    topBar.addSeparator();
    topBar.append(resetBtn);

    // 3. Two-column gridLayout: AutkMap on the left, brushable AutkPlot on the right
    const layout = gridLayout({
        columns: 'minmax(0, 1.15fr) minmax(300px, 1fr)',
        areas: ['map scatter'],
        slots: ['map', 'scatter'] as const,
    });
    layout.element.style.height = '500px';
    layout.element.style.borderRadius = 'var(--autk-radius-card)';
    layout.element.style.border = '1px solid var(--autk-border)';

    const mapPanel = panel({ title: 'Manhattan map', subtitle: 'Pan / zoom / toggle Layers menu', flush: true });
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    mapPanel.body.append(canvas);

    const plotPanel = panel({ title: 'Area vs. Perimeter', subtitle: 'Brush to select & persist' });

    layout.slots.map.append(mapPanel.element);
    layout.slots.scatter.append(plotPanel.element);
    host.append(topBar.element, layout.element);

    // 4. Initialize AutkMap and AutkPlot
    const map = new AutkMap(canvas, { showUi: { menu: true, legend: true } });
    await map.init();
    map.loadCollection('neighborhoods', { collection, property: 'properties.shape_area' });
    map.updateColorMap('neighborhoods', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
    map.updateRenderInfo('neighborhoods', { isClick: true, isColorMap: true });
    map.fitBounds();
    map.draw();

    const scatter = new AutkPlot(plotPanel.body, {
        type: 'scatterplot',
        collection,
        attributes: { axis: ['shape_area', 'shape_leng'] },
        labels: { title: ' ' },
        margins: { top: 14, right: 16, bottom: 42, left: 52 },
        width: Math.max(260, plotPanel.body.clientWidth - 28),
        height: Math.max(320, plotPanel.body.clientHeight - 24),
        events: [PlotEvent.BRUSH],
    });

    const updateReadout = () => {
        const qs = view.params().toString();
        urlReadout.textContent = qs ? `#${qs}` : '#(default view)';
    };

    const applyView = (applyCamera: boolean) => {
        const { cam, brush, brushed, box, sel, hideLayer } = view.value;
        map.updateRenderInfo('neighborhoods', { isSkip: hideLayer });

        if (applyCamera) {
            if (cam) {
                applyCameraPose(map, cam);
            } else {
                map.fitBounds();
            }
        }

        if (brushed !== null) {
            const ids = scatter.getFeatureIndex().idsAt(brushed);
            if (box) scatter.setBrushExtent(savedBrushExtent(box), { selection: ids });
            else scatter.setSelection(ids);
            map.setSelection('neighborhoods', ids);
            plotPanel.setSubtitle(`${ids.length} brushed`);
        } else if (brush) {
            scatter.setBrushExtent({ pixels: { x: [brush[0], brush[2]], y: [brush[1], brush[3]] } });
            map.setSelection('neighborhoods', scatter.selection);
            plotPanel.setSubtitle(`${scatter.selection.length} brushed`);
        } else {
            scatter.setBrushExtent(null);
            scatter.setSelection(scatter.getFeatureIndex().idsAt(sel));
            map.setSelection('neighborhoods', scatter.getFeatureIndex().idsAt(sel));
            plotPanel.setSubtitle(sel.length ? `${sel.length} selected` : 'Brush to select & persist');
        }

        map.draw();
        updateReadout();
    };

    // Restore any URL-encoded interaction immediately on load
    applyView(Boolean(view.value.cam));

    // 5. Save user interactions back into `view` (and thus the URL)
    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
        updateReadout();
    });

    map.events.on(MapEvent.LAYER_VISIBILITY, ({ layerId, visible }) => {
        if (layerId !== 'neighborhoods') return;
        view.set('hideLayer', !visible, { history: 'push', source: 'map' });
        updateReadout();
    });

    map.events.on(MapEvent.CLICK, ({ selection }) => {
        view.update({ sel: map.getFeatureIndex('neighborhoods').positionsOf(selection), brush: null, brushed: null, box: null }, { history: 'push', source: 'map' });
    });

    scatter.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase !== 'end') return;
        const { x, y } = e.extent?.normalized ?? {};
        view.update(
            { brush: null, box: x && y ? [x[0], y[0], x[1], y[1]] : null, brushed: e.extent ? scatter.getFeatureIndex().positionsOf(e.selection) : null, sel: [] },
            { history: 'push', source: 'plot' },
        );
    });

    // React to URL Back/Forward or programmatic changes
    const offView = view.onChange((next, prev, opts) => {
        if (opts.source === 'map') {
            // Camera / click / layer visibility already updated on the map; keep plot & readout in sync
            if (next.sel !== prev.sel || next.brush !== prev.brush || next.brushed !== prev.brushed || next.box !== prev.box) applyView(false);
            return;
        }
        if (opts.source === 'plot') {
            // Brush already drawn on the plot; mirror selection onto the map
            map.setSelection('neighborhoods', scatter.selection);
            plotPanel.setSubtitle(next.brushed !== null ? `${scatter.selection.length} brushed` : 'Brush to select & persist');
            map.draw();
            updateReadout();
            return;
        }
        // Restored from URL (Back/Forward) or Reset button
        applyView(true);
    });

    resetBtn.addEventListener('click', () => {
        view.update({ cam: null, brush: null, brushed: null, box: null, sel: [], hideLayer: false }, { history: 'push', source: 'reset' });
    });

    onExampleDispose(() => {
        offView();
        unbind();
        topBar.dispose();
        mapPanel.dispose();
        plotPanel.dispose();
        layout.dispose();
        scatter.destroy();
        map.destroy();
    });
}

void runExample(main);
