import { ColorMapDomainStrategy, ensureAutkIds } from '@urban-toolkit/autk-core';
import type { ColorMapOptions } from '@urban-toolkit/autk-core';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { onExampleDispose, runExample } from '../example';
import { chartCollection, destinations, hours, loadTaxiData, origins, taxiMap } from './reference-data';
import type { TaxiTrip } from './reference-data';

const limit = 400;
const labels = ['Weekday', 'Weekend'];
const colors = ['#3451b2', '#b45309'] as const;
const stops = ['pickup', 'destination'] as const;
type Stop = typeof stops[number];

async function main(): Promise<() => void> {
    const { routes, zones, zoneData } = await loadTaxiData();
    const route = { pickup: 237, destination: 230 };
    const mapStatus = document.querySelector<HTMLElement>('#taxi-map-status')!;
    const controls = new AbortController();
    let active: Stop = 'pickup';
    const status = document.querySelector<HTMLElement>('#taxi-route-status')!;
    const sampleStatus = document.querySelector<HTMLElement>('#taxi-sample-status')!;
    const scatterHosts = ['#taxi-weekday', '#taxi-weekend'].map(id => document.querySelector<HTMLElement>(id)!);
    const hourHost = document.querySelector<HTMLElement>('#taxi-hourly')!;
    let plots: AutkPlot[] = [];

    const choices = (stop: Stop) => stop === 'pickup'
        ? origins.filter(id => id !== route.destination)
        : destinations.filter(id => id !== route.pickup);
    const mapHint = () => active === 'pickup' ? 'Click a pickup zone' : 'Click a drop-off zone';
    const choose = (id: number) => {
        if (!choices(active).includes(id)) {
            mapStatus.textContent = active === 'pickup' ? 'Choose another pickup' : 'Choose another drop-off';
            return;
        }
        if (map) mapStatus.textContent = mapHint();
        if (id === route[active]) return;
        route[active] = id;
        updateRoute();
    };
    const map = await taxiMap(zoneData, [...new Set([...origins, ...destinations])], choose, true);
    const targets = document.querySelectorAll<HTMLButtonElement>('.route-target');
    const activate = (stop: Stop) => {
        active = stop;
        targets.forEach(button => button.setAttribute('aria-pressed', String(button.parentElement!.dataset.stop === stop)));
        if (map) mapStatus.textContent = mapHint();
    };
    for (const stop of stops) {
        const row = document.querySelector<HTMLElement>(`[data-stop="${stop}"]`)!;
        row.querySelector('button.route-target')!.addEventListener('click', () => activate(stop), { signal: controls.signal });
        for (const arrow of row.querySelectorAll<HTMLButtonElement>('button[data-step]')) {
            arrow.addEventListener('click', () => {
                activate(stop);
                const ids = choices(stop);
                const index = (ids.indexOf(route[stop]) + Number(arrow.dataset.step) + ids.length) % ids.length;
                choose(ids[index]);
            }, { signal: controls.signal });
        }
    }
    if (!map) document.querySelector('#route-help')!.textContent = 'Use the arrows to change zones';

    function updateRoute() {
        const { pickup, destination } = route;
        for (const stop of stops) {
            document.querySelector(`#taxi-${stop}`)!.textContent = zones.get(route[stop])!.name;
        }
        plots.forEach(plot => plot.destroy());
        const trips = routes.get(`${pickup}:${destination}`) ?? [];
        const cohorts: TaxiTrip[][] = [trips.filter(trip => !trip.weekend), trips.filter(trip => trip.weekend)];
        const sampled = cohorts.map(cohort => cohort.slice(0, limit));
        const rows = sampled.map((cohort, index) => cohort.map(trip => ({ ...trip, cohort: labels[index], hourLabel: hours[trip.hour] })));
        const combined = rows.flat();
        const bounds = {
            x: { domain: [0, Math.max(5, Math.ceil(Math.max(...combined.map(trip => trip.minutes)) / 5) * 5)] as [number, number] },
            y: { domain: [0, Math.max(5, Math.ceil(Math.max(...combined.map(trip => trip.fare)) / 5) * 5)] as [number, number] },
        };
        const style: { colorMap: ColorMapOptions; radius: number } = { radius: 3, colorMap: {
            type: 'categorical', colors, domainSpec: { type: ColorMapDomainStrategy.USER, params: labels },
        } };
        // Reuse each trip feature so the scatterplots and histogram share its autkId.
        const collections = rows.map(cohort => chartCollection(cohort));
        const sample = ensureAutkIds({ type: 'FeatureCollection', features: collections.flatMap(group => group.features) });
        const scatters = collections.map((collection, i) => {
            const plot = new AutkPlot(scatterHosts[i], {
                type: 'scatterplot', collection, width: 'auto', height: 290,
                attributes: { axis: ['minutes', 'fare'], color: 'cohort' }, scales: bounds, style,
                labels: { title: ' ', axis: ['Trip duration (min)', 'Metered fare ($)'] },
                ticks: { x: { format: '.1~f', count: 4 }, y: { format: '$.2~f', count: 5 } },
                replaceLinkedSelectionOnClick: true, preserveBrushOnResize: true,
                margins: { top: 16, right: 14, bottom: 48, left: 52 }, events: [PlotEvent.BRUSH, PlotEvent.CLICK],
            });
            plot.setAnnotations([
                { id: 'fit', type: 'line', fit: 'linear', label: 'Fit', color: '#384859' },
                { id: 'centroid', type: 'point', x: 'mean', y: 'mean', label: 'Centroid', color: '#384859' },
            ]);
            return plot;
        });
        const hourly = new AutkPlot(hourHost, {
            type: 'barchart', collection: sample, width: 'auto', height: 235,
            replaceLinkedSelectionOnClick: true,
            attributes: { axis: ['hourLabel', '@transform'] }, transform: { preset: 'binning-1d', options: { reducer: 'count' } },
            scales: { x: { domain: hours } }, ticks: { x: { label: hour => +hour.slice(0, 2) % 4 === 0 ? hour : '' } },
            labels: { title: ' ', axis: ['Pickup hour (NYC local time)', 'Sampled trips'] },
            margins: { top: 14, right: 12, bottom: 52, left: 46 }, events: [PlotEvent.CLICK],
        });
        const setStatus = (selected: number) => {
            sampleStatus.textContent = selected ? `${selected} of ${combined.length} selected` : `${combined.length} sampled trips`;
        };
        scatters.forEach((scatter, i) => {
            for (const event of [PlotEvent.BRUSH, PlotEvent.CLICK] as const) {
                scatter.events.on(event, ({ selection }) => {
                    scatters[1 - i].setSelection([]);
                    hourly.setSelection(selection);
                    setStatus(selection.length);
                });
            }
        });
        hourly.events.on(PlotEvent.CLICK, ({ selection, shares }) => {
            scatters.forEach(scatter => scatter.setSelection(selection, shares));
            setStatus(selection.length);
        });
        plots = [...scatters, hourly];
        status.textContent = `${trips.length.toLocaleString('en-US')} trips on this route`;
        document.querySelector('#weekday-count')!.textContent = `(${sampled[0].length})`;
        document.querySelector('#weekend-count')!.textContent = `(${sampled[1].length})`;
        setStatus(0);
        map?.show([pickup], destination);
    }

    updateRoute();
    return () => {
        controls.abort();
        plots.forEach(plot => plot.destroy());
        map?.destroy();
    };
}

void runExample(async () => onExampleDispose(await main()), true);
