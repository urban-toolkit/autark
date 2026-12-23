import { AutkPlot, PlotEvent, type UnifiedPlotConfig } from '@urban-toolkit/autk-plot';
import { FeatureIndex, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';

const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: Array.from({ length: 40 }, (_, i) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [i, 0] },
        properties: { volume: i + 1, speed: 10 + ((i * 7) % 40), lanes: 1 + (i % 4) },
    })),
};
const index = new FeatureIndex(collection);
const plots: AutkPlot[] = [];
const byId = (id: string) => document.getElementById(id)!;
function select(ids: AutkId[], source?: AutkPlot) {
    for (const plot of plots) if (plot !== source) plot.setSelection(ids);
    const selected = byId('selected');
    selected.textContent = ids.length
        ? 'Street numbers · ' +
          index
              .positionsOf(ids)
              .map((i) => i + 1)
              .sort((a, b) => a - b)
              .join(', ')
        : 'No streets selected';
    selected.dataset.ids = JSON.stringify(ids);
}
function chart(
    title: string,
    config: Omit<UnifiedPlotConfig, 'collection'>,
    brush: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y,
) {
    const panel = document.createElement('article'),
        host = document.createElement('div'),
        heading = document.createElement('h2');
    heading.textContent = title;
    panel.append(heading, host);
    document.querySelector('main')!.append(panel);
    const plot = new AutkPlot(host, {
        ...config,
        collection,
        width: 'auto',
        height: 290,
        margins: { left: 46, right: 32, top: 28, bottom: 48 },
        touchMode: 'scroll',
        preserveBrushOnResize: 'data',
        events: [brush, PlotEvent.CLICK, PlotEvent.HOVER],
    });
    plots.push(plot);
    plot.events.on(brush, (e) => {
        if (e.phase === 'end') select(e.selection, plot);
    });
    plot.events.on(PlotEvent.CLICK, (e) => select(e.selection, plot));
}
chart(
    'Volume and speed',
    { type: 'scatterplot', attributes: { axis: ['volume', 'speed'] } },
    PlotEvent.BRUSH,
);
chart(
    'Streets by traffic volume',
    {
        type: 'barchart',
        attributes: { axis: ['volume', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 8 } },
    },
    PlotEvent.BRUSH_X,
);
chart(
    'Volume, speed and lanes',
    { type: 'parallel-coordinates', attributes: { axis: ['volume', 'speed', 'lanes'] } },
    PlotEvent.BRUSH_Y,
);
for (const mode of ['scroll', 'brush'] as const)
    byId(mode).onclick = () => {
        plots.forEach((p) => p.setTouchMode(mode));
        for (const key of ['scroll', 'brush']) byId(key).setAttribute('aria-pressed', String(mode === key));
    };
byId('clear').onclick = () => select([]);
window.addEventListener('pagehide', (e) => {
    if (!e.persisted) plots.forEach((p) => p.destroy());
});
