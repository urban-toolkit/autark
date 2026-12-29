import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { Latest } from '@urban-toolkit/autk-ui';
import { datasets } from '../autk-map/neighborhood-layers';
function requests(host: HTMLElement, stage: HTMLElement, load: (geometry: string, signal: AbortSignal) => Promise<number>) {
    const request = new Latest();
    const loading = ui.loadingOverlay({ title: 'Loading neighborhoods' });
    const error = ui.errorToast();
    const empty = ui.emptyState({ title: 'No features in this layer', hint: 'Choose another geometry.' });
    const result = document.createElement('div');
    let geometry = 'polygons';
    const retryCurrentLayer = () => void run(geometry);
    // Example focus
    const retry = ui.button({ label: 'Retry', onClick: retryCurrentLayer });
    // End focus
    const controls = ui.buttonGroup({ label: 'Geometry', buttons: Object.entries(datasets).map(([key, layer]) => ({
        label: layer.label, onClick: () => void run(key),
    })) });
    host.append(controls.element, result, retry.element);
    stage.append(loading.element, error.element);
    async function run(key: string) {
        geometry = key;
        const current = request.start();
        const selected = controls.buttons[Object.keys(datasets).indexOf(key)].element;
        for (const { element } of controls.buttons) element.setAttribute('aria-pressed', String(element === selected));
        if (retry.element === document.activeElement) selected.focus();
        retry.element.hidden = true;
        result.replaceChildren();
        error.clear();
        loading.show();
        try {
            const count = await load(key, current.signal);
            if (!current()) return;
            result.append(count ? ui.alert({ message: count + ' features', tone: 'success' }).element : empty.element);
        } catch (cause) {
            if (!current()) return;
            error.show(String(cause));
            retry.element.hidden = false;
            retry.element.focus({ preventScroll: true });
        } finally {
            if (current()) loading.hide();
        }
    }
    onExampleDispose(() => { request.cancel(); retry.dispose(); controls.dispose(); });
    return run(geometry);
}

// Gallery
import { AutkMap } from '@urban-toolkit/autk-map';
void runExample(async () => {
    const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    let previous: string | undefined;
    await requests(document.getElementById('tools')!, document.querySelector<HTMLElement>('.map-stage')!, async (key, signal) => {
        const { file, layer, label, type, tune } = datasets[key];
        document.getElementById('map-title')!.textContent = label;
        if (previous) map.removeLayer(previous);
        previous = undefined;
        const response = await fetch(import.meta.env.BASE_URL + 'data/' + file, { signal });
        if (!response.ok) throw new Error(label + ' unavailable (HTTP ' + response.status + ')');
        const collection = await response.json();
        signal.throwIfAborted();
        if (!collection.features.length) { map.draw(); return 0; }
        map.loadCollection(layer, { collection, type });
        previous = layer;
        if (tune === 'width') map.updateRenderInfo(layer, { polylinesWidth: 120 });
        if (tune === 'size') map.updateRenderInfo(layer, { pointSize: 160 });
        map.fitBounds();
        map.draw();
        return collection.features.length;
    });
});
