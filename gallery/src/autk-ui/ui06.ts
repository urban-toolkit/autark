import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { Latest, Opening, bindUrl, choice, choices, interval, list, polygonsParam, ringParam, ringsParam, text } from '@urban-toolkit/autk-ui';
import type { AutkDb } from '@urban-toolkit/autk-db';

function latest(host: HTMLElement) {
    const queries = new Latest();
    const error = document.createElement('output');
    const banner = ui.progressBanner();
    host.append(banner.element, error);
    onExampleDispose(() => { queries.cancel(); banner.dispose(); });
    function clear() {
        queries.cancel();
        banner.hide();
        error.value = '';
    }
    async function query<T>(loadTrips: () => Promise<T>, renderTrips: (rows: T) => void) {
        error.value = '';
        banner.show('Finding trips…');
        const current = queries.start();
        const show = (trips: T) => { if (current()) renderTrips(trips); };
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

async function workspace(start: () => Promise<AutkDb>) {
    const database = new Opening<AutkDb>(db => void db.destroy());
    onExampleDispose(() => database.close());
    return database.open(start, () => {});
}

function filters(host: HTMLElement, mapHeader?: HTMLElement) {
    const options = { digits: 10, geographic: true, requireClosed: true };
    const view = choices({
        area: ringParam(options), areas: ringsParam(options),
        flows: polygonsParam(options), arrows: text({ fallback: '' }),
        endpoint: choice(['pickup', 'dropoff', 'either'], 'either'),
        regions: list(choice(['Midtown', 'Lower Manhattan'], 'Midtown'), []),
        hours: interval({ min: 0, max: 24, fallback: [0, 24] }),
    });
    // Older links contain only geometry and match either endpoint.
    const initial = !location.hash;
    onExampleDispose(bindUrl(view, { part: 'hash' }));
    if (initial) view.update({ regions: ['Midtown'], endpoint: 'pickup' });
    const label = (value: string) => value === 'pickup' ? 'Pickups' : value === 'dropoff' ? 'Drop-offs' : 'Either';
    // Example focus
    const endpoint = ui.segmented(view, 'endpoint', { label: 'Trip end', text: label });
    const mode = ui.select(view, 'endpoint', { label: 'Trip end', text: label });
    // End focus
    const regions = ui.toggles(view, 'regions', { label: 'Study areas', text: value => value });
    const clock = (hour: number) => String(hour).padStart(2, '0') + ':00';
    const hours = ui.rangeInterval(view, 'hours', {
        label: 'Pickup hours', min: 0, max: 24, commit: 'change', format: clock,
    });
    const time = ui.button({ label: 'Pickup hours', onClick: () => picker.toggle() });
    const picker = ui.popover({ anchor: time.element, topLayer: true, placement: 'bottom-end' });
    picker.body.append(hours.element);
    const clear = ui.button({ label: 'Clear areas', onClick() {
        view.update({ regions: [], area: null, areas: [], flows: [], arrows: '' }, { history: 'push' });
    } });
    const reverse = ui.button({ label: 'Reverse flow', onClick() {
        const { flows, arrows } = view.value;
        const reversed = flows.map((polygon, i) => flows[i % 2 ? i - 1 : i + 1] ?? polygon);
        const directions = arrows.split(';').map(arrow => {
            const [x1, y1, x2, y2] = arrow.split(',');
            return [x2, y2, x1, y1].join(',');
        });
        view.update({ flows: reversed, arrows: directions.join(';') }, { history: 'push' });
    } });
    const primary = ui.row([endpoint, mode, reverse, time]);
    const controls = ui.row([primary, regions], { align: 'between' });
    const panel = ui.panel({ fitContent: true });
    panel.body.append(controls.element, picker.element);
    host.append(panel.element);
    (mapHeader ?? controls.element).append(clear.element);
    function showFilters() {
        const [start, end] = view.value.hours;
        const directed = view.value.flows.length >= 2;
        const narrow = host.clientWidth < 760;
        const range = clock(start) + '–' + clock(end);
        time.element.textContent = narrow ? range : 'Pickup hours · ' + range;
        time.element.setAttribute('aria-label', 'Pickup hours ' + range);
        const toSelect = narrow && endpoint.element.contains(document.activeElement);
        const toButtons = !narrow && mode.element === document.activeElement;
        reverse.element.hidden = !directed;
        endpoint.element.hidden = directed || narrow;
        mode.element.hidden = directed || !narrow;
        regions.element.hidden = directed;
        if (directed) return;
        if (toSelect) mode.element.focus({ preventScroll: true });
        if (toButtons) endpoint.element.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true });
    }
    onExampleDispose(ui.bindResponsive(host, showFilters));
    onExampleDispose(view.onChange(showFilters));
    onExampleDispose(() => {
        for (const item of [endpoint, regions, hours, mode, reverse, clear, primary, controls, time, picker, panel]) item.dispose();
    });
    return view;
}

// Gallery
import { pairedViews } from './paired-views';
import { MapEvent } from '@urban-toolkit/autk-map';
import { samePlace, type LonLat, type Ring } from '@urban-toolkit/autk-core';
import { clearAreas, startDatabase, taxiMap, taxiStudy, INITIAL_MIDTOWN, INITIAL_LOWER_MANHATTAN } from '../autk-db/taxi-flows';
void runExample(async () => {
    const host = document.getElementById('tools')!;
    pairedViews([5, 7]);
    const db = await workspace(startDatabase);
    if (!db) return;
    const map = await taxiMap();
    const requests = latest(host);
    const study = await taxiStudy(map, db, requests.query);
    onExampleDispose(study.dispose);
    const status = document.getElementById('map-status')!;
    const view = filters(host, status.parentElement!);
    const presets = { Midtown: INITIAL_MIDTOWN, 'Lower Manhattan': INITIAL_LOWER_MANHATTAN };
    function refresh() {
        const { endpoint, hours } = view.value;
        requests.clear();
        return study.refresh(map.namedSelections, { endpoint, hours });
    }
    let restoring = false;
    function restore() {
        const { area, areas, flows, arrows } = view.value;
        restoring = true;
        try {
            clearAreas(map);
            for (const name of view.value.regions) {
                map.createNamedSelection(name).addPlace({ kind: 'region', ring: presets[name] });
            }
            for (const ring of area ? [area] : areas) map.createNamedSelection().addPlace({ kind: 'region', ring });
            const segments = arrows.split(';');
            for (let i = 0; i + 1 < flows.length; i += 2) {
                const from = flows[i], to = flows[i + 1];
                const points = segments[i / 2]?.split(',').map(Number);
                if (from.length !== 1 || to.length !== 1 || points?.length !== 4 ||
                    !points.every((value, j) => Number.isFinite(value) && Math.abs(value) <= (j % 2 ? 90 : 180))) continue;
                map.createNamedSelection().addFlow({ from: { kind: 'region', ring: from[0] },
                    to: { kind: 'region', ring: to[0] }, a: [points[0], points[1]], b: [points[2], points[3]] });
            }
            map.draw();
        } finally {
            restoring = false;
        }
        return refresh();
    }
    function save() {
        if (restoring) return;
        const regions: (keyof typeof presets)[] = [];
        const rings: Ring[] = [];
        const flows: Ring[][] = [];
        const arrows: LonLat[][] = [];
        for (const selection of map.namedSelections) {
            for (const place of selection.places) {
                if (place.kind !== 'region') continue;
                const name = selection.name;
                if ((name === 'Midtown' || name === 'Lower Manhattan') && samePlace(place, { kind: 'region', ring: presets[name] })) {
                    regions.push(name);
                } else rings.push(place.ring);
            }
            for (const flow of selection.flows) {
                if (flow.from.kind !== 'region' || flow.to.kind !== 'region') continue;
                flows.push([flow.from.ring], [flow.to.ring]);
                arrows.push([flow.a, flow.b]);
            }
        }
        view.update({ regions, area: rings.length === 1 ? rings[0] : null, areas: rings.length === 1 ? [] : rings,
            flows, arrows: arrows.map(pair => pair.flat().join(',')).join(';') }, { history: 'push', source: 'map' });
    }
    await restore();
    map.events.on(MapEvent.NAMED_SELECTION, save);
    onExampleDispose(view.onChange((next, previous, { source }) => {
        if (source === 'map') void refresh();
        else if (source === 'url' || next.regions !== previous.regions || next.area !== previous.area ||
            next.areas !== previous.areas || next.flows !== previous.flows) void restore();
        else void refresh();
    }));
});
