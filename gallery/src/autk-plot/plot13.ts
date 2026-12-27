import { onExampleDispose, runExample } from '../example';
import { mountTouchCharts } from './touch-charts';

void runExample(async () => {
    onExampleDispose(mountTouchCharts(document.getElementById('touch-charts')!));
    document.querySelector('[data-example-status]')!.textContent =
        'Choose Brush and drag across a chart or along a parallel axis. Choose Scroll to move the page again.';
}, true);
