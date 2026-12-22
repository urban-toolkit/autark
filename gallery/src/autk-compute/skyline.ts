import { ComputeRender } from '@urban-toolkit/autk-compute';
import { downtown, points, position } from './downtown';
import { choice, number, report, study } from './study';

study(async (signal) => {
    const city = await downtown(signal);
    const sites: Record<string, [number, number]> = {
        'Bowling Green': [-74.0134, 40.7049],
        'Battery Park': [-74.0164, 40.7033],
        'Pier 11': [-74.00594, 40.70323],
    };
    const render = new ComputeRender();
    return async () => {
        const eye = position(...sites[choice('site')], number('level'));
        // API in focus
        const result = await render.run({
            layers: city.layers,
            coordinateOrigin: city.coordinateOrigin,
            viewpoints: { collection: points([eye]), sampling: { directions: 8, pitchDeg: 15 } },
            camera: { fov: 90 },
            tileSize: 256,
            aggregation: { type: 'objects', coverage: 'tile-pixels' },
        });
        const objects = result.features[0].properties!.compute.render.objects;
        // Display
        const buildings = city.layers[0].collection.features.flatMap((_, i) => {
            const item = objects['blocks:' + city.index.idAt(i)];
            if (!item?.visible) return [];
            return [{ i, coverage: Number(item.coverage.fraction), views: Math.round(item.sampleRatio * 8) }];
        });
        const byArea = choice('rank') === 'Pixel coverage';
        buildings.sort((a, b) => (byArea ? 0 : b.views - a.views) || b.coverage - a.coverage);
        city.highlight(buildings.length ? [buildings[0].i] : []);
        city.mark([eye]);
        city.map.draw();
        report(
            String(buildings.length),
            'buildings visible from ' + choice('site'),
            buildings
                .slice(0, 6)
                .map((b) => [city.name(b.i), byArea ? (100 * b.coverage).toFixed(1) + '%' : b.views + ' / 8']),
            'Eight views · 524,288 pixels · Ties resolved by coverage',
        );
    };
});
