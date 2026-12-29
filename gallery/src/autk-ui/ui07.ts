import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choices, integer } from '@urban-toolkit/autk-ui';

function inspect(host: HTMLElement, stage: HTMLElement, sample: HTMLElement, change: (opacity: number) => void) {
    const view = choices({ opacity: integer({ min: 0, max: 100, fallback: 85 }) });
    const trigger = ui.button({ label: 'Display', onClick: () => display.toggle() });
    // Example focus
    const display = ui.popover({ anchor: trigger.element, title: 'Display', placement: 'bottom-start' });
    const summary = ui.modal({ title: 'Sample values', subtitle: 'Sentinel-2 · Digital numbers (DN)' });
    // End focus
    const opacity = ui.rangeSlider(view, 'opacity', {
        label: 'Image opacity', min: 0, max: 100, step: 1, format: value => value + '%',
    });
    const compare = ui.button({ label: 'Sample values', onClick() {
        display.setOpen(false);
        summary.body.replaceChildren();
        for (const reading of sample.children) {
            const line = document.createElement('p');
            line.textContent = reading.textContent;
            summary.body.append(line);
        }
        if (!sample.children.length) summary.body.textContent = sample.textContent;
        summary.setOpen(true);
    } });
    display.body.append(opacity.element);
    host.append(trigger.element, compare.element, display.element);
    stage.append(summary.element);
    change(view.value.opacity / 100);
    const off = view.onChange(({ opacity }) => change(opacity / 100));
    onExampleDispose(() => {
        off();
        for (const part of [display, summary, trigger, compare, opacity]) part.dispose();
    });
}

// Gallery
import { satellite } from '../autk-map/satellite';
void runExample(async () => {
    const { map, layer, output } = await satellite();
    inspect(document.getElementById('tools')!, document.querySelector<HTMLElement>('.map-stage')!,
        output, opacity => map.updateRenderInfo(layer, { opacity }));
});
