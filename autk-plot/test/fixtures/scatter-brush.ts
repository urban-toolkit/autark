import * as d3 from 'd3';
import { onTestFinished } from 'vitest';
import type { FeatureCollection, Geometry } from 'geojson';
import { AutkPlot, PlotEvent, type PlotConfig, type UnifiedPlotConfig } from '../../src';

export const collection: FeatureCollection = {
    type: 'FeatureCollection',
    features: [0, 5, 10].map((x, i) => ({
        type: 'Feature', autkId: i,
        geometry: { type: 'Point', coordinates: [i, i] },
        properties: { x, y: x * 10, category: ['low', 'middle', 'high'][i], series: [1, 2, 3] },
    })),
};

export function mountBrush(config: Omit<UnifiedPlotConfig, 'collection'>, source: FeatureCollection<Geometry | null> = collection) {
    const div = document.body.appendChild(document.createElement('div'));
    onTestFinished(() => div.remove());
    const plot = new AutkPlot(div, {
        width: 360, height: 340,
        margins: { left: 40, right: 20, top: 40, bottom: 40 },
        ...config, collection: source,
    });
    onTestFinished(() => plot.destroy());
    return { div, plot };
}

export function createScatter(events: PlotEvent[] = [PlotEvent.BRUSH], width = 360, scales?: PlotConfig['scales']) {
    const { div, plot } = mountBrush({ type: 'scatterplot', attributes: { axis: ['x', 'y'] }, events, width, scales });
    const overlay = div.querySelector<SVGRectElement>('.autkBrush .overlay')!;
    return { div, plot, overlay };
}

/** Only tests of D3's own programmatic events need access to the underlying behavior. */
export function d3Brush(plot: AutkPlot, div: HTMLElement, dimension = '0') {
    const instance = plot.instance as unknown as { _brushBehaviors: Map<string, d3.BrushBehavior<unknown>> };
    const behavior = instance._brushBehaviors.get(dimension)!;
    const group = d3.select(div.querySelector<SVGGElement>(dimension === '0' ? '.autkBrush' : `[autkBrushId="${dimension}"]`)!);
    return { behavior, group };
}

export function dragBrush(overlay: SVGRectElement, fromOffset: [number, number], toOffset: [number, number]) {
    const rect = overlay.getBoundingClientRect();
    const x0 = rect.left + fromOffset[0];
    const y0 = rect.top + fromOffset[1];
    const x1 = rect.left + toOffset[0];
    const y1 = rect.top + toOffset[1];

    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x0, clientY: y0, view: window }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: (x0 + x1) / 2, clientY: (y0 + y1) / 2, view: window }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, button: 0, clientX: x1, clientY: y1, view: window }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: x1, clientY: y1, view: window }));
}

export function clickOverlayToClear(overlay: SVGRectElement) {
    const rect = overlay.getBoundingClientRect();
    const x = rect.left + 5;
    const y = rect.top + 5;
    overlay.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, view: window }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, view: window }));
}
