import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { Latest } from '@urban-toolkit/autk-ui';
function requests(host: HTMLElement, stage: HTMLElement, load: (signal: AbortSignal) => Promise<number>) {
    const request = new Latest();
    // Example focus
    const loading = ui.loadingOverlay({ title: 'Loading neighborhoods' });
    const error = ui.errorToast();
    // End focus
    const empty = ui.emptyState({ title: 'No features in this layer', hint: 'Retry to reload the neighborhood polygons.' });
    const result = document.createElement('div');
    const retry = ui.button({ label: 'Retry', onClick: () => void run() });
    const simulate = ui.buttonGroup({ label: 'Simulate', className: 'autk-row', buttons: [
        { label: 'Simulate slow connection', onClick: () => void run('slow') },
        { label: 'Simulate failed request', onClick: () => void run('failure') },
    ] });
    host.append(ui.row([simulate, result, retry]).element);
    stage.append(loading.element, error.element);
    async function run(simulation?: 'slow' | 'failure') {
        const current = request.start();
        if (retry.element === document.activeElement) simulate.buttons[1].element.focus({ preventScroll: true });
        retry.element.hidden = true;
        result.replaceChildren();
        error.clear();
        loading.setState('Neighborhood polygons', simulation ? 'Simulated connection' : '');
        loading.show();
        try {
            if (simulation) {
                await new Promise(resolve => setTimeout(resolve, 1800));
                if (!current()) return;
                if (simulation === 'failure') throw new Error('Simulated request failure. Choose Retry to load this layer.');
            }
            const count = await load(current.signal);
            if (!current()) return;
            result.append(count ? ui.alert({ message: count + ' features', tone: 'success' }).element : empty.element);
            retry.element.hidden = count > 0;
        } catch (cause) {
            if (!current()) return;
            error.show(cause instanceof Error ? cause.message : String(cause));
            retry.element.hidden = false;
            retry.element.focus({ preventScroll: true });
        } finally {
            if (current()) loading.hide();
        }
    }
    onExampleDispose(() => { request.cancel(); retry.dispose(); simulate.dispose(); loading.dispose(); error.dispose(); });
    return run();
}

// Gallery
import { AutkMap } from '@urban-toolkit/autk-map';
void runExample(async () => {
    const map = new AutkMap(document.querySelector('canvas')!, { showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    let loaded = false;
    await requests(document.getElementById('tools')!, document.querySelector<HTMLElement>('.map-stage')!, async signal => {
        const response = await fetch(import.meta.env.BASE_URL + 'data/mnt_neighs_proj.geojson', { signal });
        if (!response.ok) throw new Error('Neighborhoods unavailable (HTTP ' + response.status + ')');
        const collection = await response.json();
        signal.throwIfAborted();
        if (loaded) map.removeLayer('neighborhoods');
        loaded = collection.features.length > 0;
        if (loaded) {
            map.loadCollection('neighborhoods', { collection });
            map.fitBounds();
        }
        map.draw();
        return collection.features.length;
    });
});
