import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const bands = ['Blue', 'Green', 'Red', 'Near infrared'];
function inspect(host: HTMLElement, read: () => readonly (number | null)[] | null, change: (band: number) => void,
    controls = host, inspector = host) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'autk-btn';
    trigger.textContent = 'Map band';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'autk-btn';
    close.textContent = 'Close';
    // Example focus
    const panel = ui.panel({ title: 'Map band', toolbar: close, fitContent: true });
    const summary = ui.modal({ title: 'All bands', widthPx: 340 });
    // End focus
    panel.element.setAttribute('aria-label', 'Map band');
    panel.element.hidden = true;
    const drawer = ui.bindDrawer({
        element: panel.element, trigger, closeButton: close, escape: true,
        onOpenChange(open) {
            panel.element.hidden = !open;
            if (open) close.focus({ preventScroll: true });
        },
    });
    const choices = ui.actionList({ label: 'Displayed band', items: [
        { label: 'Red', detail: 'B04', onClick: () => select(2) },
        { label: 'Near infrared', detail: 'B08', onClick: () => select(3) },
    ] });
    function select(band: number) {
        choices.actions.forEach((action, i) => action.element.setAttribute('aria-pressed', String(band === i + 2)));
        change(band);
    }
    const compare = ui.button({ label: 'All bands', onClick() {
        drawer.close();
        const values = read();
        const rows = bands.map((name, i) => [name, values?.[i]?.toString() ?? '—']);
        summary.body.replaceChildren(ui.table({ caption: 'Digital numbers (DN)', columns: ['Band', 'DN'], rows }).element);
        summary.open();
        summary.dialog.scrollIntoView({ block: 'nearest' });
    } });
    const toolbar = ui.toolbar({ label: 'Satellite image controls', items: [trigger, compare] });
    panel.body.append(choices.element);
    controls.append(toolbar.element);
    inspector.append(panel.element);
    host.append(summary.element);
    select(3);
    onExampleDispose(() => {
        for (const part of [summary, drawer, choices, panel, compare, toolbar]) part.dispose();
    });
}

// Gallery
import { satelliteLayout } from './map-layout';
import { satellite } from '../autk-map/satellite';
void runExample(async () => {
    const layout = satelliteLayout();
    let band = 3;
    const image = await satellite(() => ({ band: String(band), palette: 'viridis' }),
        (_, value) => bands[band] + ' · ' + (value === null ? 'No data' : value + ' DN'));
    inspect(layout.element, image.readSample, next => {
        if (band === next) return;
        band = next;
        image.applyBand();
    }, layout.slots.topCenter, layout.slots.left);
});
