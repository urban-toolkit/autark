import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choice, choices } from '@urban-toolkit/autk-ui';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement) {
    const view = choices({ chart: choice(['scatter', 'histogram'], 'scatter') });
    const labels = { scatter: 'Area and perimeter', histogram: 'Area distribution' };
    // Example focus
    const chartTabs = ui.tabs(view, 'chart', {
        label: 'Chart views', text: key => labels[key],
    });
    // End focus
    chartTabs.panels.scatter.append(scatter);
    chartTabs.panels.histogram.append(histogram);
    const split = ui.split({ collapseBelow: 700, children: [canvas, chartTabs] });
    host.append(split.element);
    onExampleDispose(() => { chartTabs.dispose(); split.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';

void runExample(async () => {
    await mountCharts(arrange);
});
