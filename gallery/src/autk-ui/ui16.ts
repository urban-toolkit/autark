import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

type Zone = { id: number; name: string; count: number };
function picker(host: HTMLElement, zones: Zone[], choose: (id: number) => void) {
    const trigger = ui.button({ label: 'Choose a zone', onClick: open });
    const panel = document.createElement('div');
    panel.className = 'autk-popover autk-popover-body';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Destination and trip count');
    panel.hidden = true;
    trigger.element.setAttribute('aria-haspopup', 'dialog');
    trigger.element.setAttribute('aria-expanded', 'false');
    const options = zones.map(zone => ui.rowAction({
        label: zone.name, detail: zone.count.toLocaleString('en-US') + ' trips',
        onClick() { choose(zone.id); close(); },
    }));
    const buttons = options.map(option => option.element);
    panel.append(...buttons);
    host.append(trigger.element, panel);
    panel.onkeydown = event => {
        const current = buttons.indexOf(event.target as HTMLButtonElement);
        const next = ui.navigationIndex(event.key, current, buttons.length, 'vertical');
        if (next === undefined) return;
        event.preventDefault();
        buttons[next].focus();
    };
    let close = () => {};
    function open() {
        if (!panel.hidden) return close();
        panel.hidden = false;
        trigger.element.setAttribute('aria-expanded', 'true');
        const placement = { placement: 'bottom-start' } as const;
        ui.positionAnchored(panel, trigger.element, placement);
        // Example focus
        const stop = ui.bindPosition(panel, trigger.element, placement);
        const restore = ui.trapFocus(panel);
        const off = ui.bindDismissal(panel, { anchor: trigger.element, dismiss: () => close() });
        // End focus
        buttons[0].focus();
        close = () => {
            off();
            stop();
            restore();
            panel.hidden = true;
            trigger.element.setAttribute('aria-expanded', 'false');
            trigger.element.focus({ preventScroll: true });
        };
    }
    onExampleDispose(() => { close(); for (const control of [trigger, ...options]) control.dispose(); });
}

// Gallery
import { airportTrips } from '../autk-plot/airport-trips';
void runExample(async () => {
    const trips = await airportTrips();
    onExampleDispose(trips.dispose);
    picker(document.getElementById('tools')!, trips.options, trips.chooseDestination);
}, true);
