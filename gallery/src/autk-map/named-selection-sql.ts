import { onExampleDispose, runExample } from '../example';
import { ColorMapDomainStrategy, NamedSelection, SelectionEvent, lonLatToCrs } from '@urban-toolkit/autk-core';
import type { ColorHEX, Place } from '@urban-toolkit/autk-core';
import { AutkDb, selectionSql } from '@urban-toolkit/autk-db';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection, MultiPolygon, Polygon } from 'geojson';

const BASE_URL = (import.meta as any).env.BASE_URL;
type Zones = FeatureCollection<Polygon | MultiPolygon, { id: number; name: string }>;

/** Each trip row holds the ids of the zones where it starts and ends. */
const TRIPS: TableLayout = {
    pickup: { links: { zones: 'pickup' } },
    dropoff: { links: { zones: 'dropoff' } },
};
const GROUPS = ['none', 'A', 'B', 'A and B'];
const GROUP_COLORS: ColorHEX[] = ['#e2e8f0', '#1f77b4', '#ff7f0e', '#8c564b'];

function text(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

async function main(): Promise<void> {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init();
    await db.loadCsv({ csvFileUrl: `${BASE_URL}data/taxi-gallery-trips.csv`, outputTableName: 'trips' });
    const count = async (where: string): Promise<number> => {
        const rows = await db.rawQuery({ query: `SELECT count(*) AS n FROM trips WHERE ${where}`, output: { type: 'RETURN_OBJECT' } }) as { n: number | bigint }[];
        return Number(rows[0]?.n ?? 0);
    };
    // Only zones with trips can be picked; the others give context.
    const ids = await db.rawQuery({
        query: 'SELECT pickup AS id FROM trips UNION SELECT dropoff FROM trips', output: { type: 'RETURN_OBJECT' },
    }) as { id: number }[];
    const used = new Set(ids.map(row => Number(row.id)));
    const all: Zones = await fetch(`${BASE_URL}data/taxi-gallery-zones.geojson`).then(response => response.json());
    const zones: Zones = { ...all, features: all.features.filter(feature => used.has(feature.properties.id)) };
    const city: Zones = { ...all, features: all.features.filter(feature => !used.has(feature.properties.id)) };

    const selections = [new NamedSelection('Selection A', GROUP_COLORS[1]), new NamedSelection('Selection B', GROUP_COLORS[2])];
    let active = 0;
    const place = (i: number): Place => ({ kind: 'feature', layer: 'zones', id: zones.features[i].properties.id });

    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false });
    await map.init();
    map.loadCollection('city', { collection: city, sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('city', { opacity: 0.3, showBorders: true });
    map.loadCollection('zones', { collection: zones, sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('zones', { isClick: true, showBorders: true });
    map.updateColorMap('zones', { colorMap: { type: 'categorical', colors: GROUP_COLORS, domainSpec: { type: ColorMapDomainStrategy.USER, params: GROUPS } } });
    const [x0, y0] = lonLatToCrs(map.workspaceCrs, -74.05, 40.62);
    const [x1, y1] = lonLatToCrs(map.workspaceCrs, -73.75, 40.81);
    map.fitBounds([x0, y0, x1, y1]);

    // Color each zone by the selections that hold it.
    const paint = () => {
        const groups = zones.features.map((_, i) => GROUPS[(selections[0].hasPlace(place(i)) ? 1 : 0) + (selections[1].hasPlace(place(i)) ? 2 : 0)]);
        const collection = { ...zones, features: zones.features.map((feature, i) => ({ ...feature, properties: { ...feature.properties, group: groups[i] } })) };
        map.updateThematic('zones', { collection, property: 'properties.group' });
        map.updateRenderInfo('zones', { isColorMap: true });
    };

    let pending = 0;
    const refresh = async () => {
        const [a, b] = selections;
        paint();
        for (const [s, key] of [[a, 'a'], [b, 'b']] as const) {
            text(`zones-${key}`, s.isEmpty ? 'No zones' : s.places.map(p => all.features.find(f => p.kind === 'feature' && f.properties.id === p.id)?.properties.name).join(', '));
        }
        const startA = selectionSql(a, TRIPS, { at: ['pickup'] });
        const endA = selectionSql(a, TRIPS, { at: ['dropoff'] });
        const startB = selectionSql(b, TRIPS, { at: ['pickup'] });
        const endB = selectionSql(b, TRIPS, { at: ['dropoff'] });
        text('a-to-b-sql', `${startA} AND ${endB}`);
        document.querySelector<HTMLButtonElement>('#undo-selection')!.disabled = selections[active].isEmpty;
        document.querySelector<HTMLButtonElement>('#clear-selection')!.disabled = selections[active].isEmpty;
        // Queries resolve out of order when picks are quick; only the latest updates the panel.
        const ticket = ++pending;
        const counts = await Promise.all([startA, endA, startB, endB, `${startA} AND ${endB}`, `${startB} AND ${endA}`].map(count));
        if (ticket !== pending) return;
        ['start-a', 'end-a', 'start-b', 'end-b', 'a-to-b', 'b-to-a'].forEach((id, i) => text(id, counts[i].toLocaleString('en-US')));
    };
    for (const s of selections) s.events.on(SelectionEvent.CHANGE, () => void refresh());

    map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
        if (layerId !== 'zones') return;
        // The map toggles one index per pick; the named selection, not the map highlight, holds the zones.
        const i = selection[0];
        map.setSelection('zones', []);
        if (i === undefined) return;
        const s = selections[active];
        if (!s.removePlace(place(i))) s.addPlace(place(i));
    });
    document.querySelectorAll<HTMLButtonElement>('[data-selection]').forEach(button => button.addEventListener('click', () => {
        active = Number(button.dataset.selection);
        document.querySelectorAll<HTMLButtonElement>('[data-selection]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        void refresh();
    }));
    document.querySelector('#undo-selection')!.addEventListener('click', () => selections[active].undo());
    document.querySelector('#clear-selection')!.addEventListener('click', () => selections[active].clear());

    // Start with an airport and Midtown, so the counts show something.
    selections[0].addPlace({ kind: 'feature', layer: 'zones', id: 132 });
    selections[1].addPlace({ kind: 'feature', layer: 'zones', id: 161 });
    map.draw();
}
void runExample(main);
