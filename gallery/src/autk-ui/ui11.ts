import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { bindUrl, choice, choices, omitDefault } from '@urban-toolkit/autk-ui';
import { AutkMap } from '@urban-toolkit/autk-map';
import { legendPanel } from '@urban-toolkit/autk/map-ui';
function workspace(host: HTMLElement, canvas: HTMLCanvasElement, tools: HTMLElement) {
    const native = ui.panel({ floating: true, fitContent: true, flush: true });
    // Example focus
    const map = new AutkMap(canvas, { showUi: { legend: true }, legendContainer: native.body });
    const legend = legendPanel(map.controls.legend);
    // End focus
    const view = ui.overlay({ content: canvas, bottomRight: native });
    const layout = ui.workspaceLayout({ panels: {
        map: { content: view, desktop: 'background', mobile: 'background' },
    } });
    const mode = choices({ legend: choice(['autk-map', 'autk-ui'], 'autk-map') });
    const tablist = document.createElement('div');
    tablist.className = 'autk-tablist';
    const external = ui.panel({ fitContent: true });
    external.body.append(legend.element);
    const stop = ui.bindTabs(mode, 'legend', { label: 'Legend', tablist, tab(key) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'autk-tab';
        button.textContent = key;
        tablist.append(button);
        return { button, panel: key === 'autk-map' ? native.element : external.element };
    } });
    const label = document.createElement('span');
    label.textContent = 'Legend';
    const switcher = ui.row([label, tablist]);
    tools.append(switcher.element);
    host.append(layout.element);
    const legends = ui.stack([external]);
    legends.element.classList.add('autk-ui-root');
    host.after(legends.element);
    onExampleDispose(() => { stop(); legend.dispose(); native.dispose(); external.dispose(); layout.dispose(); view.dispose(); });
    return map;
}

// Gallery
import { berlin } from '../autk-map/berlin';
void runExample(async () => {
    const canvas = document.querySelector('canvas')!;
    const host = document.getElementById('workspace')!;
    const tools = document.getElementById('tools')!;
    const map = workspace(host, canvas, tools);
    const color = await berlin(map);
    const labels = {
        category: 'Boroughs', 'category-short': 'Area classes', sequential: 'Sequential', diverging: 'Diverging',
    };
    const view = choices({ variant: omitDefault(choice(['category', 'category-short', 'sequential', 'diverging'], 'category')) });
    onExampleDispose(bindUrl(view));
    const coloring = ui.select(view, 'variant', { label: 'Coloring', text: key => labels[key] });
    const label = document.createElement('label');
    label.textContent = 'Coloring';
    label.htmlFor = coloring.element.id = 'coloring';
    tools.append(ui.row([label, coloring, tools.firstElementChild as HTMLElement]).element);
    onExampleDispose(coloring.dispose);
    onExampleDispose(view.onChange(({ variant }) => color(variant)));
    color(view.value.variant);
    map.fitBounds();
    map.draw();
    host.ariaBusy = 'false';
});
