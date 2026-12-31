import { onExampleDispose } from '../example';
import { ensureAutkIds, type AutkId, type LonLat, type NamedSelection, type Ring } from '@urban-toolkit/autk-core';
import { AutkDb, selectionSql } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import type { FeatureShare, SelectionShares } from '@urban-toolkit/autk-plot';
import type { Feature, FeatureCollection, Point } from 'geojson';

const BASE_URL = import.meta.env.BASE_URL;

const TRIPS_LAYOUT: TableLayout = {
    pickup: { location: ['pickup_lon', 'pickup_lat'] },
    dropoff: { location: ['dropoff_lon', 'dropoff_lat'] },
};

const HOURS = Array.from({ length: 24 }, (_, i) => `${String(i).padStart(2, '0')}:00`);
const DURATION_BINS = ['0–5', '5–10', '10–15', '15–20', '20–25', '25–30', '30+'];

export const INITIAL_MIDTOWN: Ring = [
    [-73.994, 40.746],
    [-73.968, 40.746],
    [-73.968, 40.766],
    [-73.994, 40.766],
    [-73.994, 40.746],
];

export const INITIAL_LOWER_MANHATTAN: Ring = [
    [-74.015, 40.703],
    [-73.988, 40.703],
    [-73.988, 40.728],
    [-74.015, 40.728],
    [-74.015, 40.703],
];

export const INITIAL_ARROW: { a: LonLat; b: LonLat } = {
    a: [-73.981, 40.756],
    b: [-74.001, 40.715],
};

interface TripSummaryRow {
    hour: number;
    duration_sec: number;
    fare_usd: number;
}

export interface MatchedTrip extends TripSummaryRow {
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

function tripBins(axis: 'hour' | 'bin', labels: readonly string[], counts: readonly number[]) {
    return ensureAutkIds({
        type: 'FeatureCollection',
        features: labels.map((label, bucket) => ({
            type: 'Feature' as const,
            geometry: null,
            properties: { [axis]: label, bucket, trips: counts[bucket] },
        })),
    });
}

type BinCoverage = Map<AutkId, FeatureShare>;

function applySubsetSelection(plot: AutkPlot, coverage: BinCoverage): void {
    const shares: SelectionShares = {};
    const selection = [];
    for (const [id, feature] of coverage) {
        selection.push(id);
        shares[id] = { feature };
    }
    plot.setSelection(selection, shares);
}

function buildSubsetSelection(
    selectedCounts: readonly number[],
    bins: readonly { autkId: AutkId; properties: { trips: number; bucket: number } }[],
): BinCoverage {
    const coverage: BinCoverage = new Map();
    bins.forEach(({ autkId, properties: { trips: totalUnits, bucket } }) => {
        const selectedUnits = selectedCounts[bucket] ?? 0;
        if (totalUnits > 0 && selectedUnits > 0) coverage.set(autkId, { selectedUnits, totalUnits });
    });
    return coverage;
}

export async function taxiMap(draw = true) {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: draw ? { selection: true } : false });
    onExampleDispose(() => map.destroy());
    const neighborhoods: FeatureCollection = await fetch(BASE_URL + 'data/mnt_neighs.geojson').then(r => r.json());
    await map.init();
    map.loadCollection('manhattan', { collection: neighborhoods, type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('manhattan', {
        color: { r: 229, g: 236, b: 240, alpha: 1 }, opacity: 0.9, showBorders: true,
    });
    map.fitBounds();
    map.draw();
    return map;
}

export async function startDatabase() {
    const db = new AutkDb();
    try {
        await db.init({ duckdbBundles });
        await db.loadCsv({ csvFileUrl: BASE_URL + 'data/manhattan-taxi-trips.csv', outputTableName: 'trips' });
        return db;
    } catch (error) {
        await db.destroy();
        throw error;
    }
}

export function clearAreas(map: AutkMap) {
    for (const selection of [...map.namedSelections]) map.removeNamedSelection(selection);
}

export function seedFlow(map: AutkMap, reverse = false) {
    clearAreas(map);
    const midtown = map.createNamedSelection('Midtown', '#3451b2');
    midtown.addPlace({ kind: 'region', ring: INITIAL_MIDTOWN });
    const lower = map.createNamedSelection('Lower Manhattan', '#b45309');
    lower.addPlace({ kind: 'region', ring: INITIAL_LOWER_MANHATTAN });
    const flow = map.createNamedSelection(reverse ? 'Lower Manhattan → Midtown' : 'Midtown → Lower Manhattan', '#6d28d9');
    const { a, b } = INITIAL_ARROW;
    flow.addFlow({
        from: reverse ? lower.places[0] : midtown.places[0],
        to: reverse ? midtown.places[0] : lower.places[0],
        a: reverse ? b : a, b: reverse ? a : b,
    });
    map.draw();
}

type Query = (load: () => Promise<MatchedTrip[]>, render: (rows: MatchedTrip[]) => void) => Promise<void>;
export interface TripFilter {
    endpoint: 'pickup' | 'dropoff' | 'either';
    hours: readonly [number, number];
}

export async function taxiStudy(map: AutkMap, db: AutkDb, query?: Query, signal?: AbortSignal) {
    const allRows = await db.rawQuery({
        query: 'SELECT hour, duration_sec, fare_usd FROM trips',
        output: { type: 'RETURN_OBJECT' },
    }) as TripSummaryRow[];
    signal?.throwIfAborted();
    const allTrips: TripSummaryRow[] = allRows.map((r) => ({
        hour: Number(r.hour),
        duration_sec: Number(r.duration_sec),
        fare_usd: Number(r.fare_usd),
    }));
    const totalTrips = allTrips.length;
    const hourly = tripBins('hour', HOURS, countByHour(allTrips));
    const durations = tripBins('bin', DURATION_BINS, countByDurationBin(allTrips));

    // Mount both plots once with the full dataset so selections highlight subsets against the overall bars.
    const hourlyPlot = new AutkPlot(document.getElementById('hourly-plot')!, {
        type: 'barchart',
        collection: hourly,
        width: 'auto',
        height: 295,
        attributes: { axis: ['hour', 'trips'] },
        scales: { x: { domain: HOURS } },
        ticks: { y: { count: 5 }, x: { label: (key) => (Number(key.slice(0, 2)) % 4 === 0 ? key : '') } },
        labels: { title: ' ', axis: ['Pickup hour (NYC local time)', 'Trips'] },
        margins: { top: 16, right: 12, bottom: 52, left: 48 },
        events: [PlotEvent.BRUSH_X],
    });

    const durationPlot = new AutkPlot(document.getElementById('duration-plot')!, {
        type: 'barchart',
        collection: durations,
        width: 'auto',
        height: 295,
        attributes: { axis: ['bin', 'trips'] },
        scales: { x: { domain: DURATION_BINS } },
        ticks: { y: { count: 5 }, x: { label: (key) => key } },
        labels: { title: ' ', axis: ['Trip duration (minutes)', 'Trips'] },
        margins: { top: 16, right: 12, bottom: 52, left: 48 },
    });

    const activeLayers = new Set<string>();
    let currentSelectedTrips: MatchedTrip[] | null = null;
    let activeSelectionMode: 'none' | 'regions' | 'flow' | 'pickup' | 'dropoff' = 'none';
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
            const coverage = buildSubsetSelection(countByDurationBin(subset), durations.features);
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
            color: { r: 52, g: 81, b: 178, alpha: 1 },
            opacity: 0.85,
            pointSize: 55,
        });
        replaceLayer('dropoff-points', { type: 'FeatureCollection', features: dropoffs }, 'points', {
            color: { r: 180, g: 83, b: 9, alpha: 1 },
            opacity: 0.85,
            pointSize: 55,
        });

        if (brushedHours) {
            const sorted = [...brushedHours].sort((a, b) => a - b);
            const range = sorted.length
                ? `${HOURS[sorted[0]]}–${HOURS[sorted[sorted.length - 1]]}`
                : 'No hours';
            setText('hourly-status', `${range} · ${subset.length.toLocaleString('en-US')} trips`);
        } else {
            setText('hourly-status', 'Drag across hours to filter trips');
        }
        const scope = activeSelectionMode === 'regions' ? 'Pickups or drop-offs in selected regions'
            : activeSelectionMode === 'flow' ? 'Trips in selected flows'
            : activeSelectionMode === 'pickup' ? 'Pickups in selected regions'
            : activeSelectionMode === 'dropoff' ? 'Drop-offs in selected regions' : 'Trips';
        setText('duration-status', `${scope} · ${subset.length.toLocaleString('en-US')} of ${totalTrips.toLocaleString('en-US')}`);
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

    const refresh = async (selections: readonly NamedSelection[], filter?: TripFilter) => {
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

        const allHours = !filter || (filter.hours[0] === 0 && filter.hours[1] === 24);
        if (allHours && flowCount === 0 && regionCount === 0) {
            setText('sql-preview', 'No map selection');
            activeSelectionMode = 'none';
            currentSelectedTrips = null;
            selectedHourSelection = null;
            brushedHours = null;
            setText('trip-summary', `All ${totalTrips.toLocaleString('en-US')} trips`);
            hourlyPlot?.setSelection([]);
            renderFilteredTrips();
            return;
        }

        const mode: 'regions' | 'flow' = flowCount > 0 ? 'flow' : 'regions';
        const clauses = mode === 'flow'
            ? flowSelections.map((selection) => selectionSql(selection, TRIPS_LAYOUT, { flow: ['pickup', 'dropoff'] }))
            : regionSelections.map((selection) => selectionSql(selection, TRIPS_LAYOUT, { at: filter && filter.endpoint !== 'either' ? [filter.endpoint] : ['pickup', 'dropoff'] }));
        const union = clauses.length === 1 ? clauses[0] : clauses.map(c => '(' + c + ')').join(' OR ');
        const where = filter
            ? '(' + (union || 'TRUE') + ') AND hour >= ' + filter.hours[0] + ' AND hour < ' + filter.hours[1]
            : union;
        setText('sql-preview', where);

        const load = async () => await db.rawQuery({
            query: `SELECT pickup_lon, pickup_lat, dropoff_lon, dropoff_lat, hour, duration_sec, fare_usd FROM trips WHERE ${where}`,
            output: { type: 'RETURN_OBJECT' },
        }) as MatchedTrip[];
        const render = (rows: MatchedTrip[]) => {
            if (ticket !== queryTicket) return;

            activeSelectionMode = !clauses.length ? 'none'
                : mode === 'flow' || !filter || filter.endpoint === 'either' ? mode : filter.endpoint;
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

            selectedHourSelection = buildSubsetSelection(countByHour(currentSelectedTrips), hourly.features);
            const pct = totalTrips > 0 ? ((currentSelectedTrips.length / totalTrips) * 100).toFixed(1) : '0.0';
            const scopeLabel = !clauses.length ? 'All Manhattan' : mode === 'flow'
                ? `${flowCount} flow${flowCount === 1 ? '' : 's'}`
                : `${regionCount} region${regionCount === 1 ? '' : 's'}`;
            setText('trip-summary', `${currentSelectedTrips.length.toLocaleString('en-US')} trips (${pct}%) · ${scopeLabel}`);
            if (hourlyPlot) applySubsetSelection(hourlyPlot, selectedHourSelection);
            renderFilteredTrips();
        };
        if (query) await query(load, render);
        else render(await load());
    };

    function dispose() {
        queryTicket++;
        hourlyPlot.destroy();
        durationPlot.destroy();
        if (!signal?.aborted) for (const id of activeLayers) map.removeLayer(id);
    }
    return { refresh, dispose };
}
