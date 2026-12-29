import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { AutkMap } from '@urban-toolkit/autk-map';
import { legendPanel } from '@urban-toolkit/autk/map-ui';
function workspace(host: HTMLElement, map: AutkMap, canvas: HTMLCanvasElement) {
    const view = ui.overlay({ content: canvas });
    const mapPanel = { content: view, desktop: 'background' } as const;
    const desktop = { bottom: { height: 175 } };
    // Example focus
    const legend = legendPanel(map.controls.legend);
    const layout = ui.workspaceLayout({ desktop, mobile: { below: 720 }, panels: {
        map: mapPanel, scale: { content: legend, desktop: 'bottom', mobile: 'pinned' },
    } });
    // End focus
    host.append(layout.element);
    onExampleDispose(() => { legend.dispose(); layout.dispose(); view.dispose(); });
}

// Gallery
import { berlin } from '../autk-map/berlin';
import { exampleVariant } from '../example';
void runExample(async () => {
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { showUi: false });
    const host = document.getElementById('workspace')!;
    workspace(host, map, canvas);
    const color = await berlin(map);
    const initial = exampleVariant('Coloring', {
        category: 'Boroughs', 'category-short': 'Area classes', sequential: 'Sequential', diverging: 'Diverging',
    }, 'variant', color);
    color(initial);
    map.fitBounds();
    map.draw();
    host.ariaBusy = 'false';
});
