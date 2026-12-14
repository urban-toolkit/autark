import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { bindUrl, choices, custom, flag, numbers } from '@urban-toolkit/autk-ui';
import { bar, gridLayout, panel } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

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
        cam: numbers(6, { digits: 1 }),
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
        const hash = location.hash || '#(default view)';
        urlReadout.textContent = hash;
    };

    const applyView = (applyCamera: boolean) => {
        const { cam, brush, sel, hideLayer } = view.value;
        map.updateRenderInfo('neighborhoods', { isSkip: hideLayer });

        if (applyCamera) {
            if (cam) {
                map.camera.resetCamera([0, 1, 0], [cam[0], cam[1], cam[2]], [cam[3], cam[4], cam[5]]);
            } else {
                map.fitBounds();
            }
        }

        if (brush) {
            scatter.setBrushExtent({ pixels: { x: [brush[0], brush[2]], y: [brush[1], brush[3]] } });
            map.setSelection('neighborhoods', scatter.selection);
            plotPanel.setSubtitle(`${scatter.selection.length} brushed`);
        } else {
            scatter.setBrushExtent(null);
            scatter.setSelection([...sel]);
            map.setSelection('neighborhoods', [...sel]);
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
        view.set('cam', [...e.lookAt, ...e.eye], { history: 'replace', source: 'map' });
        updateReadout();
    });

    map.events.on(MapEvent.LAYER_VISIBILITY, ({ layerId, visible }) => {
        if (layerId !== 'neighborhoods') return;
        view.set('hideLayer', !visible, { history: 'push', source: 'map' });
        updateReadout();
    });

    map.events.on(MapEvent.CLICK, ({ selection }) => {
        view.update({ sel: selection, brush: null }, { history: 'push', source: 'map' });
    });

    scatter.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase !== 'end') return;
        const pixels = e.extent?.pixels;
        if (pixels?.x && pixels?.y) {
            view.update(
                { brush: [pixels.x[0], pixels.y[0], pixels.x[1], pixels.y[1]], sel: [] },
                { history: 'push', source: 'plot' },
            );
        } else {
            view.update({ brush: null, sel: [] }, { history: 'push', source: 'plot' });
        }
    });

    // React to URL Back/Forward or programmatic changes
    view.onChange((_next, _prev, opts) => {
        if (opts.source === 'map') {
            // Camera / click / layer visibility already updated on the map; keep plot & readout in sync
            applyView(false);
            return;
        }
        if (opts.source === 'plot') {
            // Brush already drawn on the plot; mirror selection onto the map
            map.setSelection('neighborhoods', scatter.selection);
            plotPanel.setSubtitle(scatter.selection.length ? `${scatter.selection.length} brushed` : 'Brush to select & persist');
            map.draw();
            updateReadout();
            return;
        }
        // Restored from URL (Back/Forward) or Reset button
        applyView(true);
    });

    resetBtn.addEventListener('click', () => {
        view.update({ cam: null, brush: null, sel: [], hideLayer: false }, { history: 'push', source: 'reset' });
    });

    onExampleDispose(() => {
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
