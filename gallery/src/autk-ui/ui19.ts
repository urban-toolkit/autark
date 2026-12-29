import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function arrange(host: HTMLElement, canvas: HTMLCanvasElement, scatter: HTMLElement, histogram: HTMLElement) {
    const charts = ui.grid({ columns: 1, children: [scatter] });
    const regions: Parameters<typeof ui.bindWorkspace>[1] = {
        panels: {
            map: { content: canvas, desktop: 'background', mobile: 'background' },
            scatter: { content: charts, desktop: 'right', mobile: 'inspector' },
            histogram: { content: histogram, label: 'Area histogram', desktop: 'right', mobile: 'inspector',
                movable: { desktop: ['right', 'bottom'] } },
        },
        desktop: { right: { width: 400 }, bottom: { height: 350 } },
        mobile: { below: 740, inspector: { behavior: 'dock', initiallyCollapsed: false, initialSize: 650 } },
    };
    const measure = ui.bindResponsive(host, ({ width }) => {
        host.style.height = width < 740 ? '1000px' : '720px';
    });
    // Example focus
    const workspace = ui.bindWorkspace(host, regions);
    const initial = workspace.getState();
    // End focus
    const restore = ui.button({ label: 'Restore layout', onClick: () => workspace.restore(initial) });
    host.before(restore.element);
    onExampleDispose(() => { measure(); restore.dispose(); workspace.dispose(); charts.dispose(); });
}

// Gallery
import { mountCharts } from './linked-charts';

void runExample(async () => {
    await mountCharts(arrange);
});
