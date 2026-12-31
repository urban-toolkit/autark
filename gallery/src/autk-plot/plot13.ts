import { AutkMap } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';
import { mountTouchCharts, type Neighborhoods } from './touch-charts';

void runExample(async () => {
    const lifetime = new AbortController();
    onExampleDispose(() => lifetime.abort());
    const response = await fetch(import.meta.env.BASE_URL + 'data/mnt_neighs_proj.geojson', { signal: lifetime.signal });
    if (!response.ok) throw new Error('Could not load the Manhattan neighborhoods.');
    const neighborhoods: Neighborhoods = await response.json();
    lifetime.signal.throwIfAborted();
    const host = document.getElementById('touch-charts')!;
    const map = new AutkMap(host.querySelector('canvas')!, { showUi: false, pickOn: 'click', touchOrbit: 'off' });
    onExampleDispose(() => map.destroy());
    await map.init();
    lifetime.signal.throwIfAborted();
    onExampleDispose(mountTouchCharts(host, neighborhoods, map));
});
