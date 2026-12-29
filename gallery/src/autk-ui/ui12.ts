import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

type Zone = { id: number; name: string; count: number };
function picker(host: HTMLElement, zones: Zone[], choose: (id: number) => void) {
    const commands = zones.map(zone => ({ label: zone.name, onClick: () => choose(zone.id) }));
    // Example focus
    const destinations = ui.dropdownButton({ label: 'Destination', items: commands });
    // End focus
    const path = ui.breadcrumb([{ label: 'NYC taxis' }, { label: 'Airport arrivals' }]);
    const reset = ui.iconButton({ label: 'Return to Midtown Center', icon: 'home', onClick: () => choose(161) });
    const hint = ui.tooltip({ anchor: reset.element, text: 'Return to Midtown Center' });
    const tools = ui.toolbar({ label: 'Drop-off zone', items: [destinations, reset] });
    const menu = ui.menu({ label: 'By trip volume', items: [...zones].sort((a, b) => b.count - a.count)
        .map(zone => ({ label: zone.name + ' · ' + zone.count.toLocaleString('en-US'), onClick: () => choose(zone.id) })) });
    const ranking = ui.accordion([{ title: 'Rank by trips', content: menu }]);
    host.append(path.element, tools.element, ranking.element);
    onExampleDispose(() => { for (const control of [destinations, menu, hint, reset]) control.dispose(); });
}

// Gallery
import { airportTrips } from '../autk-plot/airport-trips';
void runExample(async () => {
    const trips = await airportTrips();
    onExampleDispose(trips.dispose);
    picker(document.getElementById('tools')!, trips.options, trips.chooseDestination);
}, true);
