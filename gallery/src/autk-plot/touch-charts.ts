import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent, type UnifiedPlotConfig } from '@urban-toolkit/autk-plot';
import { choice, choices } from '@urban-toolkit/autk-ui';
import { button, panel, segmented, stack, toolbar } from '@urban-toolkit/autk-ui/dom';
import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';

// Synthetic traffic counts (vehicles per hour), speed (km/h) and lane counts.
type Street = { streetNumber: number; volume: number; speed: number; lanes: number };
const streets: FeatureCollection<null, Street> = {
    type: 'FeatureCollection',
    features: Array.from({ length: 40 }, (_, i) => ({
        type: 'Feature',
        geometry: null,
        properties: { streetNumber: i + 1, volume: i + 1, speed: 10 + ((i * 7) % 40), lanes: 1 + (i % 4) },
    })),
};

export function mountTouchCharts(host: HTMLElement, collection = streets) {
    const index = indexFeatures(collection);
    const plots: AutkPlot[] = [];
    const view = choices({ mode: choice(['scroll', 'brush'], 'scroll') });
    const mode = segmented(view, 'mode', {
        label: 'Touch mode',
        text: value => value === 'brush' ? 'Brush' : 'Scroll',
    });
    const selected = document.createElement('output');
    selected.textContent = 'No streets selected';
    selected.setAttribute('aria-live', 'polite');
    // Reserve two lines so longer selections do not move the charts under the finger.
    Object.assign(selected.style, { flexBasis: '100%', height: '2.6em', lineHeight: '1.3', overflowY: 'auto' });

    function select(ids: AutkId[], source?: AutkPlot) {
        const next = new Set(ids);
        for (const plot of plots) {
            if (plot === source) continue;
            // A canceled brush sends the previous IDs. Replaying them would erase a peer's rectangle.
            const current = plot.selection;
            if (source && current.length === next.size && current.every(id => next.has(id))) continue;
            plot.setSelection(ids);
        }
        const numbers = ids.map(id => index.get(id)!.properties.streetNumber).sort((a, b) => a - b);
        selected.textContent = numbers.length ? 'Street numbers · ' + numbers.join(', ') : 'No streets selected';
    }

    const clear = button({ label: 'Clear', onClick: () => select([]) });
    const controls = toolbar({ label: 'Linked charts', items: [mode, clear, selected] });
    Object.assign(controls.element.style, { position: 'sticky', top: '0', zIndex: '2' });
    const charts = [
        panel({ title: 'Traffic volume and speed', fitContent: true }),
        panel({ title: 'Streets by traffic volume', fitContent: true }),
        panel({ title: 'Volume, speed and lanes', fitContent: true }),
    ];
    const layout = stack([controls, ...charts]);
    host.append(layout.element);

    function chart(target: HTMLElement, config: Omit<UnifiedPlotConfig, 'collection'>,
                   brush: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y) {
        const plot = new AutkPlot(target, {
            ...config, collection, width: 'auto', height: 290,
            labels: { ...config.labels, title: '' },
            margins: { left: 48, right: 32, top: 32, bottom: 48 },
            touchMode: view.value.mode, preserveBrushOnResize: 'data',
            events: [brush, PlotEvent.CLICK, PlotEvent.HOVER],
        });
        plots.push(plot);
        plot.events.on(brush, event => {
            if (event.phase === 'end') select(event.selection, plot);
        });
        plot.events.on(PlotEvent.CLICK, event => select(event.selection, plot));
    }

    chart(charts[0].body, {
        type: 'scatterplot', attributes: { axis: ['volume', 'speed'] },
        labels: { axis: ['Vehicles per hour', 'Speed (km/h)'] },
        scales: { x: { domain: [0, 42] }, y: { domain: [5, 55] } },
    }, PlotEvent.BRUSH);
    chart(charts[1].body, {
        type: 'barchart', attributes: { axis: ['volume', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 8 } },
        labels: { axis: ['Vehicles per hour', 'Streets'] },
    }, PlotEvent.BRUSH_X);
    chart(charts[2].body, {
        type: 'parallel-coordinates', attributes: { axis: ['volume', 'speed', 'lanes'] },
        labels: { axis: ['Veh/h', 'km/h', 'Lanes'] },
    }, PlotEvent.BRUSH_Y);

    const stop = view.onChange(({ mode }) => plots.forEach(plot => plot.setTouchMode(mode)));
    return () => {
        stop();
        plots.forEach(plot => plot.destroy());
        charts.forEach(chart => chart.dispose());
        controls.dispose();
        mode.dispose();
        clear.dispose();
        layout.element.remove();
    };
}
