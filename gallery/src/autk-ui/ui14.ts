import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choice, choices, integer, flag, text } from '@urban-toolkit/autk-ui';
import { ColorMap } from '@urban-toolkit/autk-core';
type Render = (style: { opacity: number; buildings: number; borders: boolean; visible: boolean; color: string }) => void;
const percent = (fallback: number) => integer({ min: 0, max: 100, fallback });
function controls(host: HTMLElement, render: Render) {
    const view = choices({
        opacity: percent(30), buildings: percent(75), borders: flag(), visible: flag(), color: text({ fallback: '#6794d8' }),
        tab: choice(['Districts', 'Buildings'], 'Districts'), fill: choice(['Blue', 'Amber'], 'Blue'),
    });
    view.update({ visible: true, borders: true });
    const input = host.querySelector<HTMLInputElement>('#district-opacity')!;
    const readout = host.querySelector<HTMLOutputElement>('#district-opacity-value')!;
    const format = (value: number) => value + '%';
    // Example focus
    const release = ui.bindRange(view, 'opacity', {
        label: 'District opacity', input, readout, min: 0, max: 100, format,
    });
    // End focus
    const building = host.querySelector<HTMLInputElement>('#opacity')!;
    const value = host.querySelector<HTMLOutputElement>('#opacity-value')!;
    const offBuilding = ui.bindRange(view, 'buildings', {
        label: 'Building opacity', input: building, readout: value, min: 0, max: 100, format,
    });
    const borders = document.createElement('input');
    borders.type = 'checkbox';
    const offBorders = ui.bindField(view, 'borders', {
        element: borders, read: () => borders.checked, write: checked => { borders.checked = checked; },
    });
    function button(label: string) {
        const node = document.createElement('button');
        node.type = 'button';
        node.textContent = label;
        return node;
    }
    const entries = view.fields.fill.options.map(value => ({ value, button: button(value) }));
    const colors = ui.row(entries.map(entry => entry.button)).element;
    colors.className = 'autk-segmented';
    colors.setAttribute('aria-label', 'District color');
    colors.setAttribute('role', 'group');
    const offColor = ui.bindSegmented({
        entries, pick: fill => view.set('fill', fill),
        state: fill => ({ pressed: view.value.fill === fill }), subscribe: sync => view.onChange(sync),
    });
    const borderLabel = document.createElement('label');
    borderLabel.className = 'autk-checkbox';
    borderLabel.append(borders, 'Borders');
    function slider(control: HTMLInputElement, percent: HTMLOutputElement) {
        const label = document.createElement('label');
        label.htmlFor = control.id;
        label.textContent = 'Opacity';
        const row = ui.controlRow({ leading: label, content: control, value: percent }).element;
        row.style.gridTemplateColumns = 'auto minmax(0, 1fr) auto';
        row.style.flex = '1 1 260px';
        return row;
    }
    const panels = {
        Districts: ui.row([slider(input, readout), ui.row([colors, borderLabel])]).element,
        Buildings: ui.row([slider(building, value)]).element,
    };
    const tablist = document.createElement('div');
    tablist.className = 'autk-tablist';
    const offTabs = ui.bindTabs(view, 'tab', { tablist, label: 'Layer opacity', tab(key) {
        const tab = button(key);
        tab.className = 'autk-tab';
        tablist.append(tab);
        return { button: tab, panel: panels[key] };
    } });
    const reset = ui.button({ label: 'Reset opacity', onClick: () => view.update({ opacity: 30, buildings: 75 }) });
    const header = ui.row([tablist, reset], { align: 'between' });
    const controls = ui.stack([header, panels.Districts, panels.Buildings]);
    controls.element.style.width = '100%';
    host.append(controls.element);
    const update = () => render({ ...view.value, color: view.value.fill === 'Blue' ? '#6794d8' : '#d99326' });
    update();
    onExampleDispose(view.onChange(update));
    onExampleDispose(() => [release, offBuilding, offBorders, offColor, offTabs, reset.dispose].forEach(stop => stop()));
}

// Gallery
import { salzburgMap, BUILDINGS, DISTRICTS } from '../autk-map/salzburg';
void runExample(async () => {
    const map = await salzburgMap();
    controls(document.getElementById('tools')!, ({ opacity, buildings, borders, visible, color }) => {
        map.updateRenderInfo(BUILDINGS, { opacity: buildings / 100 });
        map.updateRenderInfo(DISTRICTS, { opacity: opacity / 100, showBorders: borders, isSkip: !visible,
            color: ColorMap.hexToRgb(color as `#${string}`) });
    });
    map.draw();
});
