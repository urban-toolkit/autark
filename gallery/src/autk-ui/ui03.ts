import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { Latest } from '@urban-toolkit/autk-ui';

function latest(host: HTMLElement) {
    const queries = new Latest();
    const error = document.createElement('output');
    const banner = ui.progressBanner();
    host.append(banner.element, error);
    function clear() {
        queries.cancel();
        banner.hide();
        error.value = '';
    }
    onExampleDispose(() => { clear(); banner.dispose(); });
    async function query<T>(loadTrips: () => Promise<T>, renderTrips: (rows: T) => void) {
        error.value = '';
        banner.show('Finding trips…');
        // Example focus
        const current = queries.start();
        const show = (trips: T) => { if (current()) renderTrips(trips); };
        // End focus
        try {
            show(await loadTrips());
        } catch (cause) {
            if (current()) error.value = String(cause);
        } finally {
            if (current()) banner.hide();
        }
    }
    return { query, clear };
}

// Gallery
import { startDatabase, taxiMap, taxiStudy, clearAreas, seedFlow } from '../autk-db/taxi-flows';
void runExample(async () => {
    const db = await startDatabase();
    onExampleDispose(() => { void db.destroy(); });
    const map = await taxiMap(false);
    const host = document.getElementById('tools')!;
    const latestQuery = latest(host);
    const study = await taxiStudy(map, db, latestQuery.query);
    onExampleDispose(study.dispose);
    const direction = document.createElement('output');
    let reverse = false;
    function run() {
        seedFlow(map, reverse);
        direction.value = reverse ? 'Lower Manhattan → Midtown' : 'Midtown → Lower Manhattan';
        return study.refresh(map.namedSelections);
    }
    const flip = ui.button({ label: 'Reverse flow', onClick() { reverse = !reverse; void run(); } });
    const clear = ui.button({ label: 'Clear', onClick() {
        latestQuery.clear();
        clearAreas(map);
        direction.value = 'All Manhattan trips';
        void study.refresh([]);
    } });
    host.prepend(flip.element, clear.element, direction);
    onExampleDispose(() => { flip.dispose(); clear.dispose(); });
    await run();
});
