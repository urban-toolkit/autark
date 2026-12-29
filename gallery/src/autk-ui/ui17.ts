import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement) {
    const charts = document.createElement('div');
    charts.style.minWidth = '0';
    const trigger = ui.button({ label: 'About these measurements', onClick: () => hint.toggle() });
    const note = document.createElement('div');
    note.textContent = 'NYC Planning measures area and perimeter in State Plane coordinates. Area is in square kilometers and perimeter in kilometers.';
    note.className = 'autk-popover autk-popover-body';
    note.setAttribute('role', 'dialog');
    note.setAttribute('aria-label', 'Measurements');
    note.tabIndex = -1;
    const hint = ui.bindOverlay({ element: note, anchor: trigger.element, topLayer: true, focus: { trap: true } });
    charts.append(scatter, histogram, trigger.element, note);
    host.className = 'autk-grid-layout';
    host.append(canvas, charts);
    const layoutOptions = {
        regions: { map: canvas, charts },
        areas: ['map charts'], columns: ['1.2fr', '1fr'], rows: ['640px'],
        responsive: [{ below: 730, areas: ['map', 'charts'], columns: ['1fr'], rows: ['350px', '640px'] }],
    };
    // Example focus
    const release = ui.bindGrid(host, layoutOptions);
    // End focus
    const measure = ui.bindResponsive(host, ({ width }) => {
        host.style.height = width < 730 ? '1000px' : '640px';
    });
    onExampleDispose(() => { release(); measure(); hint.dispose(); trigger.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';

void runExample(async () => {
    await mountCharts(arrange);
});
