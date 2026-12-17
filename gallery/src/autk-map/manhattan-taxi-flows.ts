import { onExampleDispose, runExample } from '../example';
import type { LonLat, NamedSelection, Ring } from '@urban-toolkit/autk-core';
import { AutkDb, selectionSql } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureShare, SelectionShares } from '@urban-toolkit/autk-plot';
import type { Feature, FeatureCollection, Point } from 'geojson';

const BASE_URL = (import.meta as any).env.BASE_URL;

const TRIPS_LAYOUT: TableLayout = {
    pickup: { location: ['pickup_lon', 'pickup_lat'] },
    dropoff: { location: ['dropoff_lon', 'dropoff_lat'] },
};

const HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
const DURATION_BINS = ['0–5', '5–10', '10–15', '15–20', '20–25', '25–30', '30+'];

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

interface TripSummaryRow {
    hour: number;
    duration_sec: number;
    fare_usd: number;
}

interface MatchedTrip extends TripSummaryRow {
    pickup_lon: number;
    pickup_lat: number;
    dropoff_lon: number;
    dropoff_lat: number;
}

function setText(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function countByHour(trips: readonly TripSummaryRow[]): number[] {
    const counts = new Array<number>(24).fill(0);
    for (const trip of trips) {
        if (trip.hour >= 0 && trip.hour < 24) counts[trip.hour]++;
    }
    return counts;
}

function countByDurationBin(trips: readonly TripSummaryRow[]): number[] {
    const counts = new Array<number>(DURATION_BINS.length).fill(0);
    for (const trip of trips) {
        const idx = Math.min(DURATION_BINS.length - 1, Math.floor(trip.duration_sec / 300));
        counts[idx]++;
    }
    return counts;
}

function buildHourlyCollection(counts: readonly number[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: HOURS.map((label, hour) => ({
            type: 'Feature',
            geometry: null,
            properties: { hour: label, trips: counts[hour] },
        })),
    };
}

function buildDurationCollection(counts: readonly number[]): FeatureCollection<null> {
    return {
        type: 'FeatureCollection',
        features: DURATION_BINS.map((bin, i) => ({
            type: 'Feature',
            geometry: null,
            properties: { bin, trips: counts[i] },
        })),
    };
}

type BinCoverage = Map<number, FeatureShare>;

function applySubsetSelection(plot: AutkPlot, coverage: BinCoverage): void {
    const index = plot.getFeatureIndex();
    const shares: SelectionShares = {};
    const selection = [];
    for (const [position, feature] of coverage) {
        const id = index.idAt(position);
        if (id === undefined) continue;
        selection.push(id);
        shares[id] = { feature };
    }
    plot.setSelection(selection, shares);
}

function buildSubsetSelection(
    selectedCounts: readonly number[],
    totalCounts: readonly number[],
): BinCoverage {
    const coverage: BinCoverage = new Map();
    totalCounts.forEach((totalUnits, position) => {
        const selectedUnits = selectedCounts[position] ?? 0;
        if (totalUnits > 0 && selectedUnits > 0) coverage.set(position, { selectedUnits, totalUnits });
    });
    return coverage;
}

async function main(): Promise<void> {
    const db = new AutkDb();
    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: { selection: true } });
    let hourlyPlot: AutkPlot | null = null;
    let durationPlot: AutkPlot | null = null;

    onExampleDispose(() => {
        hourlyPlot?.destroy();
        durationPlot?.destroy();
        map.destroy();
        void db.destroy();
    });

    const [neighborhoods] = await Promise.all([
        fetch(`${BASE_URL}data/mnt_neighs.geojson`).then((r) => r.json()) as Promise<FeatureCollection>,
        db.init({ duckdbBundles }),
    ]);
    await db.loadCsv({
        csvFileUrl: `${BASE_URL}data/manhattan-taxi-trips.csv`,
        outputTableName: 'trips',
    });

    const allRows = await db.rawQuery({
        query: 'SELECT hour, duration_sec, fare_usd FROM trips',
        output: { type: 'RETURN_OBJECT' },
    }) as TripSummaryRow[];
    const allTrips: TripSummaryRow[] = allRows.map((r) => ({
        hour: Number(r.hour),
        duration_sec: Number(r.duration_sec),
        fare_usd: Number(r.fare_usd),
    }));
    const totalTrips = allTrips.length;
    const totalByHour = countByHour(allTrips);
    const totalByBin = countByDurationBin(allTrips);

    // Mount both plots once with the full dataset so selections highlight subsets against the overall bars.
    hourlyPlot = new AutkPlot(document.getElementById('hourly-plot')!, {
        type: 'barchart',
        collection: buildHourlyCollection(totalByHour),
        width: 'auto',
        height: 295,
        attributes: { axis: ['hour', 'trips'] },
        scales: { x: { domain: HOURS } },
        ticks: { x: { label: (key) => (Number(key.slice(0, 2)) % 4 === 0 ? key : '') } },
        labels: { title: '', axis: ['Pickup hour (NYC local time)', 'Trips'] },
        margins: { top: 22, right: 18, bottom: 52, left: 56 },
        events: [PlotEvent.BRUSH_X],
    });

    durationPlot = new AutkPlot(document.getElementById('duration-plot')!, {
        type: 'barchart',
        collection: buildDurationCollection(totalByBin),
        width: 'auto',
        height: 295,
        attributes: { axis: ['bin', 'trips'] },
        scales: { x: { domain: DURATION_BINS } },
        ticks: { x: { label: (key) => key } },
        labels: { title: '', axis: ['Trip duration (minutes)', 'Trips'] },
        margins: { top: 22, right: 18, bottom: 52, left: 56 },
    });

    await map.init();
    map.loadCollection('manhattan', { collection: neighborhoods, type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('manhattan', {
        color: { r: 229, g: 236, b: 240, alpha: 1 },
        opacity: 0.9,
        showBorders: true,
    });
    map.fitBounds();

    const activeLayers = new Set<string>();
    let currentSelectedTrips: MatchedTrip[] | null = null;
    let activeSelectionMode: 'none' | 'regions' | 'flow' = 'none';
    let selectedHourSelection: BinCoverage | null = null;
    let brushedHours: Set<number> | null = null;

    const replaceLayer = (
        id: string,
        collection: FeatureCollection,
        type: 'points',
        renderInfo: Parameters<AutkMap['updateRenderInfo']>[1],
    ) => {
        if (activeLayers.delete(id)) map.removeLayer(id);
        if (collection.features.length === 0) return;
        map.loadCollection(id, { collection, type, sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(id, renderInfo);
        activeLayers.add(id);
    };

    const renderFilteredTrips = () => {
        const activeTrips: readonly TripSummaryRow[] = currentSelectedTrips ?? allTrips;
        const subset = brushedHours
            ? activeTrips.filter((trip) => brushedHours!.has(trip.hour))
            : activeTrips;

        if (currentSelectedTrips !== null || brushedHours !== null) {
            const coverage = buildSubsetSelection(countByDurationBin(subset), totalByBin);
            if (durationPlot) applySubsetSelection(durationPlot, coverage);
        } else {
            durationPlot?.setSelection([]);
        }

        if (subset.length > 0) {
            const avgFare = subset.reduce((s, t) => s + t.fare_usd, 0) / subset.length;
            const avgMin = subset.reduce((s, t) => s + t.duration_sec, 0) / subset.length / 60;
            setText('fare-summary', `$${avgFare.toFixed(2)} avg fare · ${avgMin.toFixed(1)} min avg`);
        } else {
            setText('fare-summary', 'No matching trips');
        }

        const mapSubset = currentSelectedTrips
            ? (brushedHours ? currentSelectedTrips.filter((trip) => brushedHours!.has(trip.hour)) : currentSelectedTrips)
            : [];
        const shown = mapSubset.slice(0, 2500);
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
            const target = currentSelectedTrips ? 'map & duration chart' : 'duration chart';
            setText('hourly-status', `Filtered to ${range} · ${subset.length.toLocaleString('en-US')} trips shown on ${target}.`);
        } else if (activeSelectionMode === 'flow') {
            setText('hourly-status', 'Showing selected flow relative to all trips. Brush horizontally to filter map points and durations.');
        } else if (activeSelectionMode === 'regions') {
            setText('hourly-status', 'Showing trips starting or ending in drawn regions relative to all trips. Brush horizontally to filter map points and durations.');
        } else {
            setText('hourly-status', 'Showing all pickup hours (entire dataset). Brush horizontally to filter durations.');
        }
    };

    hourlyPlot.events.on(PlotEvent.BRUSH_X, ({ extent }) => {
        const x = extent?.data?.x;
        if (x?.kind === 'categorical' && x.keys.length > 0) {
            brushedHours = new Set(x.keys.map((k) => HOURS.indexOf(k)).filter((h) => h >= 0));
        } else {
            brushedHours = null;
            if (selectedHourSelection) {
                if (hourlyPlot) applySubsetSelection(hourlyPlot, selectedHourSelection);
            }
        }
        renderFilteredTrips();
    });

    let queryTicket = 0;

    const refresh = async (selections: readonly NamedSelection[]) => {
        const ticket = ++queryTicket;
        const flowSelections = selections.filter((selection) => selection.flows.length > 0);
        const regionSelections = selections.filter(
            (selection) => selection.places.some((place) => place.kind === 'region'),
        );
        const flowCount = flowSelections.reduce((sum, selection) => sum + selection.flows.length, 0);
        const regionCount = regionSelections.reduce(
            (sum, selection) => sum + selection.places.filter((place) => place.kind === 'region').length,
            0,
        );

        if (flowCount === 0 && regionCount === 0) {
            setText('sql-preview', 'none (showing all trips)');
            activeSelectionMode = 'none';
            currentSelectedTrips = null;
            selectedHourSelection = null;
            brushedHours = null;
            setText('trip-summary', `${totalTrips.toLocaleString('en-US')} trips (all data) · no selection`);
            hourlyPlot?.setSelection([]);
            renderFilteredTrips();
            return;
        }

        const mode: 'regions' | 'flow' = flowCount > 0 ? 'flow' : 'regions';
        const clauses = mode === 'flow'
            ? flowSelections.map((selection) => selectionSql(selection, TRIPS_LAYOUT, { flow: ['pickup', 'dropoff'] }))
            : regionSelections.map((selection) => selectionSql(selection, TRIPS_LAYOUT, { at: ['pickup', 'dropoff'] }));
        const where = clauses.length === 1 ? clauses[0] : clauses.map((c) => `(${c})`).join(' OR ');
        setText('sql-preview', where.length > 160 ? `${where.slice(0, 157)}…` : where);

        const rows = await db.rawQuery({
            query: `SELECT pickup_lon, pickup_lat, dropoff_lon, dropoff_lat, hour, duration_sec, fare_usd FROM trips WHERE ${where}`,
            output: { type: 'RETURN_OBJECT' },
        }) as MatchedTrip[];
        if (ticket !== queryTicket) return;

        activeSelectionMode = mode;
        currentSelectedTrips = rows.map((r) => ({
            pickup_lon: Number(r.pickup_lon),
            pickup_lat: Number(r.pickup_lat),
            dropoff_lon: Number(r.dropoff_lon),
            dropoff_lat: Number(r.dropoff_lat),
            hour: Number(r.hour),
            duration_sec: Number(r.duration_sec),
            fare_usd: Number(r.fare_usd),
        }));
        brushedHours = null;

        selectedHourSelection = buildSubsetSelection(countByHour(currentSelectedTrips), totalByHour);
        const pct = totalTrips > 0 ? ((currentSelectedTrips.length / totalTrips) * 100).toFixed(1) : '0.0';
        const scopeLabel = mode === 'flow'
            ? `${flowCount} flow${flowCount === 1 ? '' : 's'}`
            : `${regionCount} region${regionCount === 1 ? '' : 's'} (start or end)`;
        setText('trip-summary', `${currentSelectedTrips.length.toLocaleString('en-US')} trips (${pct}%) · ${scopeLabel}`);
        if (hourlyPlot) applySubsetSelection(hourlyPlot, selectedHourSelection);
        renderFilteredTrips();
    };

    // Seed with two region selections connected by a flow arrow so the map, SQL, and charts are live on load.
    const midtown = map.createNamedSelection('Midtown', '#126a82');
    midtown.addPlace({ kind: 'region', ring: INITIAL_MIDTOWN });
    const lowerManhattan = map.createNamedSelection('Lower Manhattan', '#ad501f');
    lowerManhattan.addPlace({ kind: 'region', ring: INITIAL_LOWER_MANHATTAN });
    const initialFlow = map.createNamedSelection('Midtown → Lower Manhattan', '#6d28d9');
    initialFlow.addFlow({
        from: { kind: 'region', ring: INITIAL_MIDTOWN },
        to: { kind: 'region', ring: INITIAL_LOWER_MANHATTAN },
        a: INITIAL_ARROW.a,
        b: INITIAL_ARROW.b,
    });

    map.events.on(MapEvent.NAMED_SELECTION, ({ selections }) => { void refresh(selections); });
    void refresh(map.namedSelections);
    map.draw();
}

void runExample(main);
