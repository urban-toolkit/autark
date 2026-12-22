import { csvParse } from 'd3-dsv';
import { ColorMapDomainStrategy, lonLatToCrs } from '@urban-toolkit/autk-core';
import { AutkPlot } from '@urban-toolkit/autk-plot';
import type { FeatureCollection, Point } from 'geojson';
import { data, host } from './study';

export const colors: `#${string}`[] = ['#167c82', '#c85422', '#6959a5', '#bd3878', '#758321'];

// Coordinates describe pickup and drop-off locations. Measure their straight-line
// separation in UTM zone 18N and retain pickup geometry in the output collection.
export async function rides(): Promise<FeatureCollection<Point>> {
    const records = csvParse(await data('manhattan-taxi-trips.csv'));
    return {
        type: 'FeatureCollection',
        features: records
            .filter((row) => +row.fare_usd > 0)
            .map((row) => {
                const pickup = [+row.pickup_lon, +row.pickup_lat];
                const [x, y] = lonLatToCrs('EPSG:32618', pickup[0], pickup[1]);
                const [u, v] = lonLatToCrs('EPSG:32618', +row.dropoff_lon, +row.dropoff_lat);
                return {
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: pickup },
                    properties: {
                        km: Math.hypot(x - u, y - v) / 1000,
                        minutes: +row.duration_sec / 60,
                        fare: +row.fare_usd,
                    },
                };
            }),
    };
}

export function scatter(signal: AbortSignal) {
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => plot?.destroy());
    return (
        collection: FeatureCollection<Point>,
        axis: [string, string],
        labels: [string, string],
        groups: string[],
    ) => {
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'scatterplot',
            collection,
            width: 'auto',
            height: 440,
            attributes: { axis, color: 'category' },
            labels: { title: axis[0] === 'km' ? 'Manhattan trips · 2015' : 'Held-out trips · 2015', axis: labels },
            margins: { top: 24, right: 22, bottom: 58, left: 64 },
            style: {
                radius: 2.6,
                colorMap: {
                    type: 'categorical',
                    colors: colors.slice(0, groups.length),
                    domainSpec: { type: ColorMapDomainStrategy.USER, params: groups },
                },
            },
        });
    };
}
