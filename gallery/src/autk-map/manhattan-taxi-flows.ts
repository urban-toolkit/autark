import { onExampleDispose, runExample } from '../example';
import { ColorMapDomainStrategy, NamedSelection, SelectionEvent, pointInRing, samePlace } from '@urban-toolkit/autk-core';
import type { ColorMapOptions, Flow, LonLat, Place, Ring } from '@urban-toolkit/autk-core';
import { AutkDb, regionPredicate, selectionSql } from '@urban-toolkit/autk-db';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { AutkMap, RegionDrawer, RegionDrawerEvent } from '@urban-toolkit/autk-map';
import type { DrawTool } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { Feature, FeatureCollection, LineString, Point, Polygon } from 'geojson';

const BASE_URL = (import.meta as any).env.BASE_URL;

const HELP: Record<DrawTool, string> = {
    none: 'Draw two regions, then drag a Flow Arrow from origin to destination.',
    polygon: 'Click vertices · Double-click, Enter, or first vertex finishes · Esc cancels.',
    rectangle: 'Drag a rectangle over Manhattan · Scroll to zoom.',
    arrow: 'Drag from an origin region to a destination region to define a flow.',
};

const TRIPS_LAYOUT: TableLayout = {
    pickup: { location: ['pickup_lon', 'pickup_lat'] },
    dropoff: { location: ['dropoff_lon', 'dropoff_lat'] },
};

const HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
const DURATION_BINS = ['0–5', '5–10', '10–15', '15–20', '20–25', '25–30', '30+'];

const PICKUP_COLOR_MAP: ColorMapOptions = {
    type: 'categorical',
    colors: ['#126a82'],
    domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Pickups'] },
};
const DROPOFF_COLOR_MAP: ColorMapOptions = {
    type: 'categorical',
    colors: ['#ad501f'],
    domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Duration'] },
};

const INITIAL_MIDTOWN: Ring = [
    [-73.994, 40.746],
    [-73.968, 40.746],
    [-73.968, 40.766],
    [-73.994, 40.766],
    [-73.994, 40.746],
];

const INITIAL_LOWER_MANHATTAN: Ring = [
    [-74.015, 40.703],
    [-73.988, 40.703],
    [-73.988, 40.728],
    [-74.015, 40.728],
    [-74.015, 40.703],
];

const INITIAL_ARROW: { a: LonLat; b: LonLat } = {
    a: [-73.981, 40.756],
    b: [-74.001, 40.715],
};

interface MatchedTrip {
    pickup_lon: number;
    pickup_lat: number;
    dropoff_lon: number;
    dropoff_lat: number;
    hour: number;
    duration_sec: number;
    fare_usd: number;
}

function setText(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function buildArrowFeatures(flows: readonly Flow[]): Feature<LineString>[] {
    const features: Feature<LineString>[] = [];
    for (const flow of flows) {
        const [x0, y0] = flow.a;
        const [x1, y1] = flow.b;
        features.push({
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: [[x0, y0], [x1, y1]] },
        });
        const angle = Math.atan2(y1 - y0, x1 - x0);
        const headLen = Math.min(0.0045, Math.hypot(x1 - x0, y1 - y0) * 0.25);
        for (const offset of [Math.PI - 0.45, Math.PI + 0.45]) {
            const hx = x1 + headLen * Math.cos(angle + offset);
            const hy = y1 + headLen * Math.sin(angle + offset);
            features.push({
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: [[x1, y1], [hx, hy]] },
            });
        }
    }
    return features;
}

function buildHourlyCollection(trips: MatchedTrip[]): FeatureCollection<null> {
    const counts = new Array<number>(24).fill(0);
    for (const trip of trips) {
        if (trip.hour >= 0 && trip.hour < 24) counts[trip.hour]++;
    }
    return {
        type: 'FeatureCollection',
        features: HOURS.map((label, hour) => ({
            type: 'Feature',
            geometry: null,
            properties: { hour: label, trips: counts[hour], series: 'Pickups' },
        })),
    };
}

function buildDurationCollection(trips: MatchedTrip[]): FeatureCollection<null> {
    const counts = new Array<number>(DURATION_BINS.length).fill(0);
    for (const trip of trips) {
        const idx = Math.min(DURATION_BINS.length - 1, Math.floor(trip.duration_sec / 300));
        counts[idx]++;
    }
    const denom = trips.length || 1;
    return {
        type: 'FeatureCollection',
        features: DURATION_BINS.map((bin, i) => ({
            type: 'Feature',
            geometry: null,
            properties: { bin, share: trips.length ? counts[i] / denom : 0, series: 'Duration' },
        })),
    };
}

async function main(): Promise<void> {
    const db = new AutkDb();
    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false });
    let drawer: RegionDrawer | null = null;
    let hourlyPlot: AutkPlot | null = null;
    let durationPlot: AutkPlot | null = null;

    onExampleDispose(() => {
        drawer?.destroy();
        hourlyPlot?.destroy();
        durationPlot?.destroy();
        map.destroy();
        void db.destroy();
    });

    const [neighborhoods] = await Promise.all([
        fetch(`${BASE_URL}data/mnt_neighs.geojson`).then((r) => r.json()) as Promise<FeatureCollection>,
        db.init(),
    ]);
    await db.loadCsv({
        csvFileUrl: `${BASE_URL}data/manhattan-taxi-trips.csv`,
        outputTableName: 'trips',
    });

    const totalRows = await db.rawQuery({
        query: 'SELECT count(*) AS n FROM trips',
        output: { type: 'RETURN_OBJECT' },
    }) as { n: number | bigint }[];
    const totalTrips = Number(totalRows[0]?.n ?? 0);

    // Mount both plots first so the left flex .map-stage reaches its final height before AutkMap measures the canvas.
    hourlyPlot = new AutkPlot(document.getElementById('hourly-plot')!, {
        type: 'barchart',
        collection: buildHourlyCollection([]),
        width: 'auto',
        height: 295,
        attributes: { axis: ['hour', 'trips'], series: 'series' },
        scales: { x: { domain: HOURS } },
        ticks: { x: { label: (key) => (Number(key.slice(0, 2)) % 4 === 0 ? key : '') } },
        labels: { title: '', axis: ['Pickup hour (NYC local time)', 'Matched trips'] },
        margins: { top: 22, right: 18, bottom: 52, left: 56 },
        style: { colorMap: PICKUP_COLOR_MAP },
        events: [PlotEvent.BRUSH_X],
    });

    durationPlot = new AutkPlot(document.getElementById('duration-plot')!, {
        type: 'barchart',
        collection: buildDurationCollection([]),
        width: 'auto',
        height: 295,
        attributes: { axis: ['bin', 'share'], series: 'series' },
        scales: { x: { domain: DURATION_BINS }, y: { domain: [0, 1] } },
        ticks: { x: { label: (key) => key }, y: { format: '.0%' } },
        labels: { title: '', axis: ['Trip duration (minutes)', 'Share of trips'] },
        margins: { top: 22, right: 18, bottom: 52, left: 56 },
        style: { colorMap: DROPOFF_COLOR_MAP },
    });

    await map.init();
    map.loadCollection('manhattan', { collection: neighborhoods, type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('manhattan', {
        color: { r: 229, g: 236, b: 240, alpha: 1 },
        opacity: 0.9,
        showBorders: true,
    });
    map.fitBounds();

    const selection = new NamedSelection('Manhattan flows', '#126a82');
    const drawnRegions: Ring[] = [];
    const undoStack: ('region' | 'flow')[] = [];
    const activeLayers = new Set<string>();
    let currentTrips: MatchedTrip[] = [];
    let brushedHours: Set<number> | null = null;

    const replaceLayer = (
        id: string,
        collection: FeatureCollection,
        type: 'polygons' | 'polylines' | 'points',
        renderInfo: Parameters<AutkMap['updateRenderInfo']>[1],
    ) => {
        if (activeLayers.delete(id)) map.removeLayer(id);
        if (collection.features.length === 0) return;
        map.loadCollection(id, { collection, type, sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(id, renderInfo);
        activeLayers.add(id);
    };

    const renderFilteredTrips = () => {
        const subset = brushedHours
            ? currentTrips.filter((trip) => brushedHours!.has(trip.hour))
            : currentTrips;

        durationPlot?.updateCollection(buildDurationCollection(subset));

        if (subset.length > 0) {
            const avgFare = subset.reduce((s, t) => s + t.fare_usd, 0) / subset.length;
            const avgMin = subset.reduce((s, t) => s + t.duration_sec, 0) / subset.length / 60;
            setText('fare-summary', `$${avgFare.toFixed(2)} avg fare · ${avgMin.toFixed(1)} min avg`);
        } else {
            setText('fare-summary', 'No matching trips');
        }

        const shown = subset.slice(0, 2500);
        const pickups: Feature<Point>[] = shown.map((row) => ({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: [row.pickup_lon, row.pickup_lat] },
        }));
        const dropoffs: Feature<Point>[] = shown.map((row) => ({
            type: 'Feature',
            properties: {},
            geometry: { type: 'Point', coordinates: [row.dropoff_lon, row.dropoff_lat] },
        }));

        replaceLayer('pickup-points', { type: 'FeatureCollection', features: pickups }, 'points', {
            color: { r: 18, g: 106, b: 130, alpha: 1 },
            opacity: 0.85,
            pointSize: 55,
        });
        replaceLayer('dropoff-points', { type: 'FeatureCollection', features: dropoffs }, 'points', {
            color: { r: 173, g: 80, b: 31, alpha: 1 },
            opacity: 0.85,
            pointSize: 55,
        });

        if (brushedHours) {
            const sorted = [...brushedHours].sort((a, b) => a - b);
            const range = sorted.length
                ? `${HOURS[sorted[0]]}–${HOURS[sorted[sorted.length - 1]]}`
                : 'No hours';
            setText('hourly-status', `Filtered to ${range} · ${subset.length.toLocaleString('en-US')} trips shown on map & duration chart.`);
        } else {
            setText('hourly-status', 'Showing all pickup hours. Brush horizontally to filter map points and durations.');
        }
    };

    hourlyPlot.events.on(PlotEvent.BRUSH_X, ({ extent }) => {
        const x = extent?.data?.x;
        if (x?.kind === 'categorical' && x.keys.length > 0) {
            brushedHours = new Set(x.keys.map((k) => HOURS.indexOf(k)).filter((h) => h >= 0));
        } else {
            brushedHours = null;
        }
        renderFilteredTrips();
    });

    let queryTicket = 0;

    const refresh = async () => {
        const flows = selection.flows;
        const originRings: Ring[] = [];
        const destRings: Ring[] = [];
        const neutralRings: Ring[] = [];

        for (const ring of drawnRegions) {
            const place: Place = { kind: 'region', ring };
            const isOrigin = flows.some((f) => samePlace(f.from, place));
            const isDest = flows.some((f) => samePlace(f.to, place));
            if (isOrigin) originRings.push(ring);
            if (isDest) destRings.push(ring);
            if (!isOrigin && !isDest) neutralRings.push(ring);
        }

        const toPolygons = (rings: Ring[]): FeatureCollection<Polygon> => ({
            type: 'FeatureCollection',
            features: rings.map((ring) => ({
                type: 'Feature',
                properties: {},
                geometry: { type: 'Polygon', coordinates: [ring] },
            })),
        });

        replaceLayer('regions-neutral', toPolygons(neutralRings), 'polygons', {
            color: { r: 100, g: 116, b: 139, alpha: 1 },
            opacity: 0.22,
            showBorders: true,
        });
        replaceLayer('regions-origin', toPolygons(originRings), 'polygons', {
            color: { r: 18, g: 106, b: 130, alpha: 1 },
            opacity: 0.26,
            showBorders: true,
        });
        replaceLayer('regions-dest', toPolygons(destRings), 'polygons', {
            color: { r: 173, g: 80, b: 31, alpha: 1 },
            opacity: 0.26,
            showBorders: true,
        });
        replaceLayer('flow-arrows', { type: 'FeatureCollection', features: buildArrowFeatures(flows) }, 'polylines', {
            color: { r: 15, g: 23, b: 42, alpha: 1 },
            opacity: 0.9,
            polylinesWidth: 75,
        });

        document.querySelector<HTMLButtonElement>('#undo-action')!.disabled = undoStack.length === 0;
        document.querySelector<HTMLButtonElement>('#clear-all')!.disabled = drawnRegions.length === 0 && flows.length === 0;

        const where = selectionSql(selection, TRIPS_LAYOUT, { flow: ['pickup', 'dropoff'] });
        setText('sql-preview', where.length > 160 ? `${where.slice(0, 157)}…` : where);

        if (flows.length === 0) {
            currentTrips = [];
            brushedHours = null;
            setText('trip-summary', `${drawnRegions.length} region${drawnRegions.length === 1 ? '' : 's'} · drag a Flow Arrow`);
            hourlyPlot?.updateCollection(buildHourlyCollection([]));
            renderFilteredTrips();
            return;
        }

        const ticket = ++queryTicket;
        const rows = await db.rawQuery({
            query: `SELECT pickup_lon, pickup_lat, dropoff_lon, dropoff_lat, hour, duration_sec, fare_usd FROM trips WHERE ${where}`,
            output: { type: 'RETURN_OBJECT' },
        }) as MatchedTrip[];
        if (ticket !== queryTicket) return;

        currentTrips = rows.map((r) => ({
            pickup_lon: Number(r.pickup_lon),
            pickup_lat: Number(r.pickup_lat),
            dropoff_lon: Number(r.dropoff_lon),
            dropoff_lat: Number(r.dropoff_lat),
            hour: Number(r.hour),
            duration_sec: Number(r.duration_sec),
            fare_usd: Number(r.fare_usd),
        }));
        brushedHours = null;

        const pct = totalTrips > 0 ? ((currentTrips.length / totalTrips) * 100).toFixed(1) : '0.0';
        setText('trip-summary', `${currentTrips.length.toLocaleString('en-US')} trips (${pct}%) · ${flows.length} flow${flows.length === 1 ? '' : 's'}`);
        hourlyPlot?.updateCollection(buildHourlyCollection(currentTrips));
        renderFilteredTrips();
    };

    selection.events.on(SelectionEvent.CHANGE, () => { void refresh(); });

    drawer = new RegionDrawer(map, canvas.parentElement!, {
        color: () => (drawer?.tool === 'arrow' ? '#0f172a' : '#126a82'),
    });

    drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
        try {
            regionPredicate(ring, ['pickup_lon', 'pickup_lat']);
            drawnRegions.push(ring);
            undoStack.push('region');
            setText('tool-help', drawnRegions.length < 2
                ? 'Region added. Draw a second region, then connect them with Flow Arrow.'
                : 'Region added. Switch to Flow Arrow and drag from origin to destination.');
            void refresh();
        } catch (error) {
            setText('tool-help', `Region ignored: ${(error as Error).message}`);
        }
    });

    drawer.events.on(RegionDrawerEvent.ARROW, ({ from, to }) => {
        const originRing = [...drawnRegions].reverse().find((ring) => pointInRing(from, ring));
        const destRing = [...drawnRegions].reverse().find((ring) => pointInRing(to, ring));
        if (!originRing || !destRing) {
            setText('tool-help', 'Start and end the Flow Arrow inside two drawn regions.');
            return;
        }
        const added = selection.addFlow({
            from: { kind: 'region', ring: originRing },
            to: { kind: 'region', ring: destRing },
            a: from,
            b: to,
        });
        if (added) {
            undoStack.push('flow');
            setText('tool-help', 'Flow added: blue points = pickups in origin, orange = dropoffs in destination.');
        } else {
            setText('tool-help', 'That origin-to-destination flow is already active.');
        }
    });

    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((button) => {
        button.addEventListener('click', () => {
            const tool = button.dataset.tool as DrawTool;
            drawer?.setTool(tool);
            document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
                b.setAttribute('aria-pressed', String(b === button));
            });
            setText('tool-help', HELP[tool]);
        });
    });

    document.querySelector('#undo-action')!.addEventListener('click', () => {
        const last = undoStack.pop();
        if (last === 'flow') {
            selection.undo();
        } else if (last === 'region') {
            const removed = drawnRegions.pop();
            if (removed) {
                const place: Place = { kind: 'region', ring: removed };
                for (const flow of [...selection.flows]) {
                    if (samePlace(flow.from, place) || samePlace(flow.to, place)) {
                        selection.removeFlow(flow);
                    }
                }
            }
            void refresh();
        }
    });

    document.querySelector('#clear-all')!.addEventListener('click', () => {
        drawnRegions.length = 0;
        undoStack.length = 0;
        if (!selection.isEmpty) {
            selection.clear();
        } else {
            void refresh();
        }
    });

    // Seed with Midtown -> Lower Manhattan so the map, points, SQL, and charts are live on load.
    drawnRegions.push(INITIAL_MIDTOWN, INITIAL_LOWER_MANHATTAN);
    undoStack.push('region', 'region', 'flow');
    selection.addFlow({
        from: { kind: 'region', ring: INITIAL_MIDTOWN },
        to: { kind: 'region', ring: INITIAL_LOWER_MANHATTAN },
        a: INITIAL_ARROW.a,
        b: INITIAL_ARROW.b,
    });
    map.draw();
}

void runExample(main);
