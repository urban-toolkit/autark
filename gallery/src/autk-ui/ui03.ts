import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choice, choices } from '@urban-toolkit/autk-ui';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement, header: HTMLElement) {
    const view = choices({ chart: choice(['scatter', 'histogram'], 'scatter') });
    const labels = { scatter: 'Area and perimeter', histogram: 'Area distribution' };
    // Example focus
    const chartTabs = ui.tabs(view, 'chart', {
        label: 'Chart views', text: key => labels[key],
    });
    // End focus
    chartTabs.panels.scatter.append(scatter);
    chartTabs.panels.histogram.append(histogram);
    const charts = ui.grid({ columns: 1, children: [chartTabs] });
    for (const slot of [scatter, histogram]) {
        slot.style.cssText = 'flex:1;min-height:0;min-width:0;contain:size';
    }
    const layout = ui.bindWorkspace(host, {
        panels: {
            map: { content: canvas, desktop: 'background', mobile: 'background' },
            charts: { content: charts, label: 'Charts', desktop: 'bottom', mobile: 'inspector',
                movable: { desktop: ['right', 'bottom'] } },
        },
        desktop: {
            right: { resizable: true, label: 'Chart width', initialSize: 440, minSize: 360, maxSize: 500 },
            bottom: { resizable: true, label: 'Chart height', initialSize: 370, minSize: 360, maxSize: 410 },
        },
        mobile: { below: 740, inspector: { title: 'Charts', behavior: 'dock', initiallyCollapsed: false, initialSize: 390, minSize: 388 } },
    });
    const initial = layout.getState();
    const restore = ui.button({ label: 'Restore layout', onClick: () => layout.restore(initial) });
    header.append(restore.element);
    const measure = ui.bindResponsive(host, ({ width }) => {
        host.style.height = width < 740 ? '680px' : '640px';
    });
    onExampleDispose(() => { measure(); restore.dispose(); layout.dispose(); charts.dispose(); chartTabs.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';

void runExample(async () => {
    await mountCharts(arrange, true);
});
