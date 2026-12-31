import { linkedCharts } from '../autk-plot/linked-charts';

type Arrange = (host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement, header: HTMLElement) => void;

/** Keep both layouts on the same PLOT09 marks, bins and selection events. */
export function mountCharts(arrange: Arrange, fitHeight = false) {
    const host = document.getElementById('grid-host')!;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', 'Manhattan neighborhoods');
    const scatter = document.createElement('div');
    const histogram = document.createElement('div');
    scatter.id = 'plotScatter';
    histogram.id = 'plotHistogram';
    arrange(host, canvas, scatter, histogram, document.getElementById('chart-header')!);
    return linkedCharts(canvas, scatter, histogram, document.getElementById('reading')!, fitHeight);
}
