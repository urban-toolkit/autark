import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

type Zone = { id: number; name: string; count: number };
function picker(host: HTMLElement, zones: Zone[], choose: (id: number) => void) {
    const ranked = [...zones].sort((a, b) => b.count - a.count);
    // Example focus
    const destinations = ui.dropdownButton({ label: 'Destination', placement: 'bottom-start', flip: false,
        items: ranked.map(zone => ({ label: zone.name, title: zone.count.toLocaleString('en-US') + ' trips',
            onClick: () => choose(zone.id) })),
    });
    // End focus
    const tools = ui.toolbar({ label: 'Drop-off zone', items: [destinations] });
    host.append(tools.element);
    function highlight(id: number) {
        destinations.menu.buttons.forEach((button, index) => {
            button.setAttribute('aria-current', String(ranked[index].id === id));
        });
    }
    highlight(161);
    onExampleDispose(() => {
        destinations.dispose();
        tools.dispose();
    });
    return highlight;
}

// Gallery
import { pairedViews } from './paired-views';
import { mapLayout } from './map-layout';
import { airportTrips } from '../autk-plot/airport-trips';
void runExample(async () => {
    pairedViews([5, 7]);
    const footer = document.getElementById('zone-navigation')!;
    const navigation = ui.grid({
        columns: ['auto', 'minmax(0, 1fr)', 'auto'], children: Array.from(footer.children) as HTMLElement[],
    });
    footer.append(navigation.element);
    onExampleDispose(navigation.dispose);
    const layout = mapLayout();
    let highlight: ((id: number) => void) | undefined;
    const trips = await airportTrips(id => highlight?.(id));
    onExampleDispose(trips.dispose);
    highlight = picker(layout.slots.topLeft, trips.options, trips.chooseDestination);
}, true);
