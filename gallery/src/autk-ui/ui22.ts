import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement) {
    const handle = document.createElement('div');
    handle.className = 'autk-resize-handle';
    handle.dataset.edge = 'left';
    const charts = document.createElement('div');
    charts.style.cssText = 'position:relative;min-width:0';
    charts.append(handle, scatter, histogram);
    host.style.display = 'grid';
    host.append(canvas, charts);
    const preferences = ui.contentSizes({ sizeKey: 'gallery.ui22.charts' });
    const size = ui.sizeState({ initialSize: preferences.width() ?? 440, onSizeChange: preferences.saveWidth });
    function range() {
        const available = host.clientWidth;
        const max = available < 660 ? available : available - 310;
        return { available, min: Math.min(320, max), max, value: charts.offsetWidth };
    }
    const bounds = () => size.bounds(range());
    function render() {
        const narrow = host.clientWidth < 660;
        host.style.gridTemplateColumns = narrow ? '100%' : '1fr ' + bounds().value + 'px';
        canvas.style.height = narrow ? '350px' : '580px';
        handle.hidden = narrow;
        resize.sync();
    }
    function onResize(width: number) {
        size.resize(width, range());
        render();
    }
    // Example focus
    const resize = ui.bindResize(handle, {
        edge: 'left', label: 'Chart width', bounds, onResize,
    });
    // End focus
    const stop = ui.bindResponsive(host, render);
    onExampleDispose(() => { stop(); resize.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';

void runExample(async () => {
    await mountCharts(arrange);
});
