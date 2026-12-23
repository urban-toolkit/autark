import { ComputeRaycast } from '@urban-toolkit/autk-compute';
import { downtown, points, position } from './downtown';
import { choice, number, report, study } from './study';

study(async (signal) => {
    const city = await downtown(signal);
    const observer = position(-74.00594, 40.70323, 2);
    const targets: Record<string, [number, number]> = {
        'Trinity Church': [-74.0114, 40.7081],
        'Bowling Green': [-74.0134, 40.7049],
        'City Hall Park': [-74.0064, 40.7125],
    };
    const scene = await new ComputeRaycast().prepare(city);
    signal.addEventListener('abort', () => void scene.dispose());
    let hasRoute = false;
    return async () => {
        const target = position(...targets[choice('route')], number('height'));
        const mode = choice('query');
        // API in focus
        const result = await scene.run({
            origins: points([observer]),
            sampling: { type: 'target', target },
            query:
                mode === 'All buildings'
                    ? { type: 'all', distinctBy: 'feature', maxHits: 128 }
                    : { type: mode === 'Closest building' ? 'closest' : 'any' },
            signal,
        });
        const [origin] = result.collection!.features;
        const { count, truncated } = origin.properties!.compute.raycast;
        if (truncated) throw new Error('Increase the hit limit to inspect the full route.');
        const hits = Array.from({ length: count }, (_, rank) => result.hitById(origin.autkId, { rank })!);
        // Display
        // An any-hit query can return an arbitrary obstruction. Only use its Boolean result.
        const detailed = mode !== 'Blocked or clear';
        city.highlight(detailed ? hits.map((h) => h.autkId!) : []);
        if (hasRoute) city.map.removeLayer('route');
        city.map.loadCollection('route', {
            type: 'polylines',
            collection: {
                type: 'FeatureCollection',
                features: [
                    {
                        type: 'Feature',
                        properties: {},
                        geometry: { type: 'LineString', coordinates: [observer, target] },
                    },
                ],
            },
        });
        city.map.updateRenderInfo('route', { polylinesWidth: 8, color: { r: 16, g: 85, b: 195, alpha: 1 } });
        hasRoute = true;
        city.mark([observer, target]);
        city.map.draw();
        report(
            hits.length ? 'Blocked' : 'Clear',
            'Pier 11 to ' + choice('route'),
            detailed ? hits.slice(0, 6).map((h) => [city.name(h.autkId!), Math.round(h.distance) + ' m']) : [],
            mode === 'All buildings' ? hits.length + ' distinct buildings · First six listed' : mode,
        );
    };
});
