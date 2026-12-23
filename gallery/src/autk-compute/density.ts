import { csvParse } from 'd3-dsv';
import { lonLatToCrs } from '@urban-toolkit/autk-core';
import { GpuWorkspace } from '@urban-toolkit/autk-compute';
import { data, host, number, report, study } from './study';

study(async (signal) => {
    const trips = csvParse(await data('manhattan-taxi-trips.csv'));
    const points = new Float32Array(trips.length * 2);
    trips.forEach((trip, i) => {
        const [x, y] = lonLatToCrs('EPSG:32618', +trip.pickup_lon, +trip.pickup_lat);
        points.set([x - 582000, y - 4505000], 2 * i);
    });
    // Sample the Manhattan area in meters, with north at the top.
    const width = 120,
        height = 210;
    const grid = new Float32Array(width * height * 2);
    for (let i = 0; i < width * height; i++)
        grid.set([((i % width) + 0.5) * 100, (height - Math.floor(i / width) - 0.5) * 100], 2 * i);
    return async () => {
        const bandwidth = number('bandwidth');
        // API in focus
        const density = await GpuWorkspace.run(async (gpu) => {
            const samples = await gpu.upload(points, 2);
            const model = await gpu.fit({ algorithm: 'kde', input: samples, parameters: { bandwidth } });
            const queries = await gpu.upload(grid, 2);
            const result = await model.predict(queries);
            return gpu.read(result);
        }, signal);
        // Display
        const peak = Math.max(...density);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.style.cssText = 'display:block;height:465px;width:auto;max-width:100%;margin:auto';
        canvas.setAttribute(
            'aria-label',
            'North-up pickup density over a 12 by 21 km grid. Darker areas have higher density.',
        );
        const ctx = canvas.getContext('2d')!;
        const pixels = ctx.createImageData(width, height);
        let mass = 0;
        density.forEach((value, i) => {
            mass += value * 10000;
            // Use the same nonlinear scale in all three views.
            const t = 1 - Math.exp(-value * 1e6 * 55);
            pixels.data.set([240 - 231 * t, 248 - 157 * t, 247 - 125 * t, 255], 4 * i);
        });
        ctx.putImageData(pixels, 0, 0);
        host().replaceChildren(canvas);
        report(
            (peak * 1e6).toFixed(4),
            'Peak probability density per km²',
            [
                ['Bandwidth', bandwidth + ' m'],
                ['Pickups', trips.length.toLocaleString('en-US')],
                ['Mass in view', (100 * mass).toFixed(1) + '%'],
            ],
            'North up · 100 m sampling grid · Darker teal means higher density',
        );
    };
});
