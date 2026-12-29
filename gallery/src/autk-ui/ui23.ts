import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { Opening } from '@urban-toolkit/autk-ui';
import type { AutkDb } from '@urban-toolkit/autk-db';
function workspace(host: HTMLElement, startDatabase: () => Promise<AutkDb>,
    showTrips: (db: AutkDb) => void, hideTrips: () => void) {
    // Example focus
    const database = new Opening<AutkDb>(db => void db.destroy());
    const open = () => database.open(startDatabase, showTrips);
    // End focus
    const status = document.createElement('output');
    let generation = 0;
    async function request() {
        const version = generation;
        status.value = 'Opening taxi data…';
        try {
            const db = await open();
            if (version === generation && db) status.value = 'Taxi data open';
        } catch (error) {
            if (version === generation) status.value = 'Open failed. Try again. ' + String(error);
        }
    }
    function close() {
        generation++;
        hideTrips();
        database.close();
        status.value = 'Taxi data closed';
    }
    const commands = ui.buttonGroup({ label: 'Taxi analysis', buttons: [
        { label: 'Open trips', onClick: () => void request() }, { label: 'Close trips', onClick: close },
    ] });
    host.append(commands.element, status);
    onExampleDispose(() => { close(); commands.dispose(); });
    return request;
}

// Gallery
import { startDatabase, taxiMap, taxiStudy, seedFlow } from '../autk-db/taxi-flows';
void runExample(async () => {
    const map = await taxiMap(false);
    seedFlow(map);
    const charts = document.querySelector<HTMLElement>('.taxi-analysis')!;
    const predicate = document.querySelector<HTMLElement>('.flow-sql')!;
    let active: AbortController | undefined;
    let dispose: (() => void) | undefined;
    const message = document.createElement('output');
    const host = document.getElementById('tools')!;
    host.after(message);
    function hide() {
        dispose?.();
        active?.abort();
        dispose = undefined;
        message.value = '';
        charts.hidden = predicate.hidden = true;
    }
    async function show(db: AutkDb) {
        const { signal } = active = new AbortController();
        try {
            const study = await taxiStudy(map, db, undefined, signal);
            if (signal.aborted) { study.dispose(); return; }
            dispose = study.dispose;
            await study.refresh(map.namedSelections);
            if (!signal.aborted) charts.hidden = predicate.hidden = false;
        } catch (error) {
            if (!signal.aborted) message.value = String(error);
        }
    }
    hide();
    const open = workspace(host, startDatabase, db => void show(db), hide);
    await open();
});
