import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseManifest } from '../../../../../src/pulse/data';
import { UrbanPulseHeatmapEngine } from '../../../../../src/pulse/heatmap';

const manifest = parseManifest(JSON.parse(readFileSync(new URL('../../../../fixtures/pulse/manifest.json', import.meta.url), 'utf8')));
const nyc = `event_id,timestamp,latitude,longitude
1,2025-01-01T05:00:00Z,40.75,-73.98
2,2025-01-01T05:15:00Z,40.75,-73.98
3,2025-01-02T04:59:00Z,40.75,-73.98`;
const sf = `event_id,timestamp,latitude,longitude
1,2025-01-01T20:15:00Z,37.78,-122.4`;

it.each([['nyc', 'sf'], ['city-a', 'city_a'], ['NYC', 'nyc']])('isolates local event bins and raster extents for %s and %s', async (east, west) => {
    const engine = new UrbanPulseHeatmapEngine({ ...manifest.heatmap, smoothingSigma: 0 });
    try {
        await engine.loadDatasetEvents({ ...manifest.datasets[0], id: east }, nyc);
        await engine.loadDatasetEvents({ ...manifest.datasets[1], id: west }, sf);
        const results = await Promise.all([
            engine.buildBinHeatmap(east, 'hour', 0),
            engine.buildBinHeatmap(west, 'hour', 12),
            engine.buildBinHeatmap(east, 'hour', 12),
            engine.buildBinHeatmap(east, 'hour', 23),
        ]);
        expect(results.map(r => r.eventCount)).toEqual([2, 1, 0, 1]);
        const extents = results.map(r => r.raster.bbox);
        expect(extents[0]).toHaveLength(4);
        expect(extents[1]).not.toEqual(extents[0]);
        expect(extents[2]).toEqual(extents[0]);
        expect(extents[3]).toEqual(extents[0]);
        const peaks = results.map(({ raster }) => {
            const properties = raster.features[0].properties!;
            expect([properties.rasterResX, properties.rasterResY]).toEqual([48, 48]);
            return Math.max(...properties.band_1);
        });
        expect(peaks).toEqual([2, 1, 0, 1]);
    } finally {
        await engine.destroy();
    }
}, 30_000);
