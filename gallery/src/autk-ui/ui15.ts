import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function bindInspector(host: HTMLElement, stage: HTMLElement, sample: HTMLElement) {
    function action(label: string) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'autk-btn';
        button.textContent = label;
        return button;
    }
    const trigger = action('Inspector');
    const closeButton = action('Close inspector');
    const element = document.createElement('aside');
    element.className = 'autk-drawer';
    element.dataset.side = 'right';
    element.setAttribute('aria-label', 'Sample inspector');
    const more = action('About the bands');
    const reading = document.createElement('p');
    const update = () => { reading.textContent = Array.from(sample.children, item => item.textContent).join(' · ') || sample.textContent; };
    const observer = new MutationObserver(update);
    observer.observe(sample, { childList: true, subtree: true });
    update();
    const body = ui.stack([closeButton, reading, more]).element;
    body.classList.add('autk-drawer-body');
    element.append(body);
    // Example focus
    const drawer = ui.bindDrawer({ element, trigger, closeButton, escape: true });
    // End focus
    const backdrop = document.createElement('div');
    backdrop.className = 'autk-modal-backdrop';
    const done = action('Done');
    const info = document.createElement('p');
    info.textContent = 'Sentinel-2 · September 3, 2024. B02, B03 and B04 measure visible light. B08 measures near infrared. Each reading covers a 10 m pixel.';
    const dialog = ui.stack([info, done]).element;
    dialog.classList.add('autk-modal');
    dialog.setAttribute('aria-label', 'About the bands');
    backdrop.append(dialog);
    const modal = ui.bindModal(backdrop, { dialog, closeButton: done });
    more.onclick = () => modal.setOpen(true);
    const help = action('Units');
    const hint = document.createElement('div');
    hint.className = 'autk-popover autk-popover-body';
    hint.tabIndex = -1;
    hint.setAttribute('role', 'dialog');
    hint.setAttribute('aria-label', 'Units');
    hint.textContent = 'Digital numbers (DN) retain the original values even above the display limit.';
    const popup = ui.bindPopover(hint, { anchor: help, toggleOnClick: true, placement: 'bottom-start' });
    host.append(trigger, help, hint);
    stage.append(element, backdrop);
    onExampleDispose(() => {
        observer.disconnect();
        for (const item of [popup, modal, drawer]) item.dispose();
    });
}

// Gallery
import { satellite } from '../autk-map/satellite';
void runExample(async () => {
    const { output } = await satellite();
    bindInspector(document.getElementById('tools')!, document.querySelector<HTMLElement>('.map-stage')!, output);
});
