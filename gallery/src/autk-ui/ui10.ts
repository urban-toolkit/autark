import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choice, choices, integer, flag, text } from '@urban-toolkit/autk-ui';
import { ColorMap } from '@urban-toolkit/autk-core';
type Render = (style: { opacity: number; buildings: number; borders: boolean; visible: boolean; color: string }) => void;
const percent = (fallback: number) => integer({ min: 0, max: 100, fallback });
function controls(host: HTMLElement, render: Render, sizing = host, corner = host) {
    const view = choices({
        opacity: percent(30), buildings: percent(75), borders: flag(), visible: flag(), color: text({ fallback: '#6794d8' }),
        active: choice(['Districts', 'Buildings'], 'Districts'),
    });
    view.update({ visible: true, borders: true });
    const visible = ui.switchControl(view, 'visible', { label: 'Visible' });
    const color = ui.colorInput(view, 'color', { label: 'District color', disabled: state => !state.visible });
    const style = ui.row([visible, color.input], { align: 'between' });
    const layers = ui.segmented(view, 'active', { label: 'Layer', text: value => value });
    const borders = ui.button({ label: 'Toggle district borders', onClick: () => view.set('borders', !view.value.borders) });
    const reset = ui.button({ label: 'Reset opacity', onClick: () => view.update({ opacity: 30, buildings: 75 }) });
    const tools = ui.row([layers, borders, reset]);
    const options = { min: 0, max: 100, format: (v: number) => v + '%' };
    const districts = ui.rangeSlider(view, 'opacity', { ...options, label: 'District opacity' });
    const buildings = ui.rangeSlider(view, 'buildings', { ...options, label: 'Building opacity' });
    const width = document.createElement('input');
    const readout = document.createElement('output');
    const label = document.createElement('label');
    label.textContent = 'Toolbar width';
    width.id = label.htmlFor = 'toolbar-width';
    const preview = ui.controlRow({ leading: label, content: width, value: readout });
    const toolbar = ui.panel({ floating: true, fitContent: true });
    toolbar.body.append(ui.stack([tools, style, districts, buildings]).element);
    const sizer = ui.panel({ floating: true, fitContent: true });
    sizer.body.append(preview.element);
    sizing.append(sizer.element);
    corner.append(toolbar.element);
    // Keep the compact selector and the overflow trigger side by side.
    const min = 230;
    // Keep the preferred width independent of layer edits and temporary viewport constraints.
    const size = choices({ width: integer({ min, fallback: min }) });
    const stop = ui.bindRange(size, 'width', {
        label: 'Toolbar width', input: width, readout, min, max: Math.max(min, host.clientWidth),
        step: 1, format: value => value + ' px',
    });
    function resize() {
        // Leave the top-left map menu and the right inset free.
        const available = Math.max(0, host.clientWidth - (corner === host ? 0 : 72));
        if (!available) return;
        sizer.element.style.width = Math.min(320, host.clientWidth - 24) + 'px';
        width.min = String(Math.min(min, available));
        width.max = String(available);
        width.value = String(Math.min(available, size.value.width));
        width.disabled = available <= min;
        toolbar.element.style.width = width.value + 'px';
        readout.value = width.value + ' px';
    }
    resize();
    onExampleDispose(size.onChange(resize));
    const measure = ui.bindResponsive(host, resize);
    // Example focus
    const compact = ui.bindCompactSelection(layers.element, {
        label: 'Layer', container: toolbar.element, below: 400,
    });
    // End focus
    const overflow = ui.bindOverflow(tools.element, {
        items: [{ element: layers.element, priority: 1 }, borders, reset],
    });
    function update() {
        buildings.element.hidden = view.value.active !== 'Buildings';
        style.element.hidden = districts.element.hidden = !buildings.element.hidden;
        districts.input.disabled = borders.element.disabled = !view.value.visible;
        render(view.value);
    }
    update();
    onExampleDispose(view.onChange(update));
    onExampleDispose(() => {
        stop();
        measure();
        overflow();
        compact();
        layers.dispose();
        for (const item of [visible, color, borders, reset, districts, buildings, toolbar, sizer]) item.dispose();
    });
}

// Gallery
import { mapLayout } from './map-layout';
import { salzburgMap, BUILDINGS, DISTRICTS } from '../autk-map/salzburg';
void runExample(async () => {
    const layout = mapLayout();
    layout.setBottomRightOffset(30);
    const map = await salzburgMap();
    controls(layout.element, ({ opacity, buildings, borders, visible, color }) => {
        map.updateRenderInfo(BUILDINGS, { opacity: buildings / 100 });
        map.updateRenderInfo(DISTRICTS, { opacity: opacity / 100, showBorders: borders, isSkip: !visible,
            color: ColorMap.hexToRgb(color as `#${string}`) });
    }, layout.slots.bottomRight, layout.slots.topRight);
    map.draw();
});
