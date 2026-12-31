import { ColorMapDomainStrategy, indexFeatures } from '@urban-toolkit/autk-core';
import type { ColorMapOptions } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { airports, chartCollection, destinations, hours, loadTaxiData, taxiMap } from './reference-data';
import type { TaxiTrip } from './reference-data';

const groups = ['JFK', 'LaGuardia'];
const hourBuckets = hours.map((_, hour) => String(hour));
const colorMap: ColorMapOptions = { type: 'categorical', colors: ['#3451b2', '#b45309'],
    domainSpec: { type: ColorMapDomainStrategy.USER, params: groups } };
const binWidth = 15;
const bins = Array.from({ length: 8 }, (_, i) => `${i * binWidth}–${(i + 1) * binWidth}`);

function profile(trips: TaxiTrip[][]) {
    const collection = chartCollection(trips.flatMap((cohort, airport) => hours.flatMap((_, hour) => {
        const values = cohort.filter(trip => trip.hour === hour).map(trip => trip.minutes).sort((a, b) => a - b);
        if (!values.length) return [];
        const value = (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
        return [{ airport: groups[airport], hour, count: values.length, value, series: [{ timestamp: hour, value }] }];
    })));
    return { collection, byId: indexFeatures(collection) };
}

function hourLabel(selected: Map<string, Set<number>> | null): string {
    if (!selected) return 'All hours';
    const keys = [...new Set([...selected.values()].flatMap(set => [...set]))].sort((a, b) => a - b);
    if (!keys.length) return 'No hours';
    if (keys.length === 1) return hours[keys[0]];
    const last = keys[keys.length - 1];
    return last - keys[0] + 1 === keys.length ? `${hours[keys[0]]}–${hours[last]}` : `${keys.length} hours`;
}

function distribution(trips: TaxiTrip[][]) {
    return chartCollection(trips.flatMap((cohort, airport) => {
        const counts = new Array<number>(bins.length).fill(0);
        for (const trip of cohort) counts[Math.min(bins.length - 1, Math.floor(trip.minutes / binWidth))]++;
        return cohort.length === 0 ? [] : bins.map((bin, i) => ({ bin, airport: groups[airport], share: counts[i] / cohort.length }));
    }));
}

export async function airportTrips(onChange?: (zone: number) => void) {
    const { routes, zones, zoneData } = await loadTaxiData();
    let destination = 161;
    const routeTrips = () => airports.map(airport => routes.get(`${airport}:${destination}`) ?? []);
    let trips = routeTrips();
    let points = profile(trips);
    const zoneName = document.querySelector<HTMLElement>('#taxi-destination')!;
    const previous = document.querySelector<HTMLButtonElement>('#previous-zone')!;
    const next = document.querySelector<HTMLButtonElement>('#next-zone')!;
    const summary = document.querySelector<HTMLElement>('#taxi-route-status')!;
    const pointStatus = document.querySelector<HTMLElement>('#taxi-point-status')!;
    const distributionStatus = document.querySelector<HTMLElement>('#taxi-hours-status')!;
    const hint = pointStatus.textContent;
    const timeline = new AutkPlot(document.querySelector<HTMLElement>('#taxi-timeline')!, {
        type: 'linechart', collection: points.collection, width: 'auto', height: 325,
        attributes: { axis: ['series'], series: 'airport' }, transform: { preset: 'reduce-series' },
        scales: { x: { domain: hourBuckets } },
        ticks: { x: { label: key => +key % 4 === 0 ? hours[+key] : '' } },
        labels: {
            title: ' ', axis: ['Pickup hour (NYC local time)', 'Median minutes'],
            seriesPoint: ({ series, bucket, value }) => `${series} · ${hours[+bucket]} · ${value.toFixed(1)} min`,
        },
        preserveBrushOnResize: true,
        margins: { top: 34, right: 18, bottom: 56, left: 58 }, style: { colorMap },
        events: [PlotEvent.HOVER, PlotEvent.BRUSH_X, PlotEvent.CLICK],
    });
    timeline.setAnnotations([{ id: 'morning', type: 'band', x: [hourBuckets[7], hourBuckets[9]], label: 'Morning rush', color: '#67676c' }]);
    const histogram = new AutkPlot(document.querySelector<HTMLElement>('#taxi-distribution')!, {
        type: 'barchart', collection: distribution(trips), width: 'auto', height: 325,
        attributes: { axis: ['bin', 'share'], series: 'airport' }, scales: { x: { domain: bins }, y: { domain: [0, 1] } },
        ticks: { y: { format: '.0%', count: 5 } },
        labels: { title: ' ', axis: ['Trip duration (minutes)', 'Share of trips'] },
        margins: { top: 34, right: 16, bottom: 80, left: 58 }, style: { colorMap },
    });
    const showHours = (selected: Map<string, Set<number>> | null) => {
        const visibleTrips = selected ? trips.map((cohort, i) => cohort.filter(trip => selected.get(groups[i])?.has(trip.hour))) : trips;
        histogram.updateCollection(distribution(visibleTrips));
        distributionStatus.textContent = `${hourLabel(selected)} · ${visibleTrips[0].length.toLocaleString('en-US')} JFK · ${visibleTrips[1].length.toLocaleString('en-US')} LaGuardia`;
    };
    const updateLabels = () => {
        const total = trips.reduce((count, cohort) => count + cohort.length, 0);
        onChange?.(destination);
        zoneName.textContent = zones.get(destination)!.name;
        summary.textContent = `${total.toLocaleString('en-US')} trips`;
        pointStatus.textContent = hint;
    };
    const chooseDestination = (id: number) => {
        if (!destinations.includes(id) || id === destination) return;
        destination = id;
        trips = routeTrips();
        points = profile(trips);
        timeline.updateCollection(points.collection);
        showHours(null);
        updateLabels();
        map?.show(airports, destination, { labels: groups, colorMap });
    };
    const map = await taxiMap(zoneData, [...airports, ...destinations], chooseDestination);
    const step = (offset: number) => {
        const index = (destinations.indexOf(destination) + offset + destinations.length) % destinations.length;
        chooseDestination(destinations[index]);
    };
    const controls = new AbortController();
    previous.addEventListener('click', () => step(-1), { signal: controls.signal });
    next.addEventListener('click', () => step(1), { signal: controls.signal });
    timeline.events.on(PlotEvent.BRUSH_X, ({ extent }) => {
        const x = extent?.data?.x;
        const selected = x?.kind === 'categorical' ? new Set(x.keys.map(Number)) : null;
        showHours(selected && new Map(groups.map(id => [id, selected])));
    });
    timeline.events.on(PlotEvent.CLICK, ({ selection }) => {
        const selected = new Map<string, Set<number>>();
        for (const id of selection) {
            const point = points.byId.get(id);
            if (!point) continue;
            const { airport, hour } = point.properties;
            const set = selected.get(airport) ?? new Set<number>();
            set.add(hour);
            selected.set(airport, set);
        }
        showHours(selection.length ? selected : null);
    });
    timeline.events.on(PlotEvent.HOVER, ({ selection }) => {
        const point = points.byId.get(selection[0])?.properties;
        if (!point) { pointStatus.textContent = hint; return; }
        pointStatus.textContent = `${point.airport} · ${hours[point.hour]} · ${point.value.toFixed(1)} min · ${point.count.toLocaleString('en-US')} trips`;
    });
    map?.show(airports, destination, { labels: groups, colorMap });
    updateLabels();
    showHours(null);
    const options = destinations.map(id => ({
        id, name: zones.get(id)!.name,
        count: airports.reduce((sum, origin) => sum + (routes.get(origin + ':' + id)?.length ?? 0), 0),
    }));
    return { options, chooseDestination, dispose() { controls.abort(); timeline.destroy(); histogram.destroy(); map?.destroy(); } };
}
