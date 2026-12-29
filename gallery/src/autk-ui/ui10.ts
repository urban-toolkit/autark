import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choice, choices, interval, list } from '@urban-toolkit/autk-ui';

function filters(host: HTMLElement) {
    const view = choices({
        endpoint: choice(['pickup', 'dropoff'], 'pickup'),
        regions: list(choice(['Midtown', 'Lower Manhattan'], 'Midtown'), ['Midtown']),
        hours: interval({ min: 0, max: 24, fallback: [0, 24] }),
    });
    const label = (value: string) => value === 'pickup' ? 'Pickups' : 'Drop-offs';
    const endpoint = ui.radioGroup(view, 'endpoint', { label: 'Endpoint', text: label });
    const regions = ui.toggles(view, 'regions', { label: 'Regions', text: value => value });
    // Example focus
    const hours = ui.rangeInterval(view, 'hours', {
        label: 'Pickup hours (end excluded)', min: 0, max: 24, commit: 'change',
    });
    // End focus
    const mode = ui.select(view, 'endpoint', { label: 'Trip end', text: label });
    const areas = ui.multiSelect(view, 'regions', { label: 'Study areas' });
    const panes = ui.split({ collapseBelow: 630, children: [
        ui.section({ title: 'Trip filters', content: ui.stack([endpoint, regions, hours]) }),
        ui.section({ title: 'Compact controls', content: ui.row([
            ui.field({ label: 'Trip end', input: mode.element }), ui.field({ label: 'Study areas', input: areas.element }),
        ]) }),
    ] });
    host.append(panes.element);
    onExampleDispose(() => { for (const item of [endpoint, regions, hours, mode, areas, panes]) item.dispose(); });
    return view;
}

// Gallery
import { INITIAL_MIDTOWN, INITIAL_LOWER_MANHATTAN, startDatabase, clearAreas, taxiMap, taxiStudy } from '../autk-db/taxi-flows';
void runExample(async () => {
    const db = await startDatabase();
    onExampleDispose(() => { void db.destroy(); });
    const map = await taxiMap(false);
    const study = await taxiStudy(map, db);
    onExampleDispose(study.dispose);
    const view = filters(document.getElementById('tools')!);
    const refresh = () => {
        const { regions, endpoint, hours } = view.value;
        clearAreas(map);
        for (const name of regions) {
            map.createNamedSelection(name).addPlace({ kind: 'region',
                ring: name === 'Midtown' ? INITIAL_MIDTOWN : INITIAL_LOWER_MANHATTAN });
        }
        map.draw();
        return study.refresh(map.namedSelections, { endpoint, hours });
    };
    onExampleDispose(view.onChange(refresh));
    await refresh();
});
