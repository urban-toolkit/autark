import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choices, integer, flag, text } from '@urban-toolkit/autk-ui';
import { ColorMap } from '@urban-toolkit/autk-core';
type Render = (style: { opacity: number; buildings: number; borders: boolean; visible: boolean; color: string }) => void;
const percent = (fallback: number) => integer({ min: 0, max: 100, fallback });
function controls(host: HTMLElement, render: Render) {
    const view = choices({
        opacity: percent(30), buildings: percent(75), borders: flag(), visible: flag(), color: text({ fallback: '#6794d8' }),
    });
    view.update({ visible: true, borders: true });
    const disabled = (state: { visible: boolean }) => !state.visible;
    // Example focus
    const fill = ui.colorInput(view, 'color', { label: 'District color', disabled });
    const visible = ui.switchControl(view, 'visible', { label: 'Show districts' });
    // End focus
    const borders = ui.checkbox(view, 'borders', { label: 'Borders', disabled });
    const opacity = ui.numberInput(view, 'opacity', { label: 'District opacity (%)', min: 0, max: 100, disabled });
    const buildings = ui.rangeSlider(view, 'buildings', { label: 'Building opacity', min: 0, max: 100, format: v => v + '%' });
    const fields = ui.fieldGroup({ label: 'Districts', fields: [
        ui.row([visible, borders]),
        ui.row([ui.field({ label: 'Fill', input: fill.input }), ui.field({ label: 'Opacity (%)', input: opacity.input })]),
    ] });
    host.append(ui.stack([fields]).element, buildings.element);
    render(view.value);
    onExampleDispose(view.onChange(render));
    onExampleDispose(() => { for (const control of [visible, borders, opacity, fill, buildings]) control.dispose(); });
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
