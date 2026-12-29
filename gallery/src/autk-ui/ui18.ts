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
        active: choice(['Districts', 'Buildings'], 'Districts'),
    });
    view.update({ visible: true, borders: true });
    const layers = ui.segmented(view, 'active', { label: 'Layer', text: value => value });
    const borders = ui.button({ label: 'Toggle district borders', onClick: () => view.set('borders', !view.value.borders) });
    const reset = ui.button({ label: 'Reset opacity', onClick: () => view.update({ opacity: 30, buildings: 75 }) });
    const tools = ui.row([layers, borders, reset]);
    tools.element.style.width = '100%';
    const options = { min: 0, max: 100, format: (v: number) => v + '%' };
    const districts = ui.rangeSlider(view, 'opacity', { ...options, label: 'District opacity' });
    const buildings = ui.rangeSlider(view, 'buildings', { ...options, label: 'Building opacity' });
    host.append(tools.element, districts.element, buildings.element);
    // Example focus
    const compact = ui.bindCompactSelection(layers.element, {
        label: 'Layer', container: host, below: 400,
    });
    // End focus
    const overflow = ui.bindOverflow(tools.element, {
        items: [{ element: layers.element, priority: 1 }, borders, reset],
    });
    function update() {
        buildings.element.hidden = view.value.active !== 'Buildings';
        districts.element.hidden = !buildings.element.hidden;
        render(view.value);
    }
    update();
    onExampleDispose(view.onChange(update));
    onExampleDispose(() => {
        overflow();
        compact();
        for (const item of [layers, borders, reset, districts, buildings]) item.dispose();
    });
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
