import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { Latest } from '@urban-toolkit/autk-ui';
import { kpiGrid, progressBanner } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

function simulatedSlowQuery(ids: readonly number[], signal: AbortSignal, collection: FeatureCollection): Promise<{ count: number; totalArea: number }> {
    return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => {
            const items = ids.length ? ids.map((i) => collection.features[i]).filter(Boolean) : collection.features;
            const totalArea = items.reduce((sum, f) => sum + Number(f.properties?.shape_area ?? 0), 0);
            resolve({ count: items.length, totalArea });
        }, 800);
        signal.addEventListener('abort', () => {
            window.clearTimeout(timer);
            reject(new DOMException('Canceled', 'AbortError'));
        }, { once: true });
    });
}

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    await map.init();
    map.loadCollection('neighborhoods', { collection });
    map.fitBounds();
    map.draw();

    const body = document.querySelector<HTMLElement>('#plotBody')!;
    body.replaceChildren();
    const plot = new AutkPlot(body, {
        type: 'barchart',
        collection,
        attributes: { axis: ['shape_area', '@transform'] },
        transform: { preset: 'binning-1d', options: { bins: 8 } },
        labels: { title: ' ', axis: ['', 'Count'] },
        margins: { top: 14, right: 16, bottom: 68, left: 46 },
        width: Math.max(280, body.clientWidth - 32),
        height: 390,
        events: [PlotEvent.BRUSH_X],
    });

    const appHost = document.querySelector<HTMLElement>('#app')!;
    const status = document.querySelector<HTMLElement>('#queryStatus')!;
    const kpiHost = document.querySelector<HTMLElement>('#kpiHost')!;
    kpiHost.replaceChildren();
    const kpis = kpiGrid();
    kpiHost.append(kpis.element);

    // Latest invalidates older runs and aborts their AbortSignal on new brushes or Cancel
    const query = new Latest();
    let completed = 0;
    let canceled = 0;

    const banner = progressBanner({
        onCancel: () => {
            query.cancel();
            banner.hide();
            canceled++;
            status.textContent = `Query canceled (${completed} completed, ${canceled} canceled).`;
        },
    });
    appHost.append(banner.element);

    const runQuery = async (ids: readonly number[]) => {
        const current = query.start();
        banner.show(`Querying ${ids.length || collection.features.length} neighborhoods…`);
        try {
            const result = await simulatedSlowQuery(ids, current.signal, collection);
            if (!current()) return;
            completed++;
            map.setSelection('neighborhoods', [...ids]);
            kpis.render([
                { label: 'Matched', value: String(result.count) },
                { label: 'Total area', value: `${(result.totalArea / 1e6).toFixed(1)}M` },
                { label: 'Runs', value: String(completed), tone: 'gain' },
                { label: 'Canceled', value: String(canceled) },
            ]);
            status.textContent = ids.length
                ? `Committed brush end: ${ids.length} neighborhoods selected.`
                : 'Brush cleared: showing all neighborhoods.';
        } catch (error) {
            if (error instanceof DOMException && error.name === 'AbortError') return;
            throw error;
        } finally {
            if (current()) banner.hide();
        }
    };

    // Only start the slow query once the user finishes (or clears) the brush
    plot.events.on(PlotEvent.BRUSH_X, (e) => {
        if (e.phase === 'end') void runQuery(e.selection);
    });

    void runQuery([]);

    onExampleDispose(() => {
        query.cancel();
        banner.dispose();
        plot.destroy();
        map.destroy();
    });
}

void runExample(main);
