import { csvParse } from 'd3-dsv';
import { AutkComputeEngine, registerAlgorithm, unregisterAlgorithm } from '@urban-toolkit/autk-compute';
import { computeBoundingBox, ensureAutkIds, lonLatToCrs, pointInGeometry, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, MultiPolygon, Point } from 'geojson';

export type Neighborhoods = FeatureCollection<MultiPolygon, { ntaname: string }>;

// This CSV has no trip key. Rank its distinct records by content, with a stable tie-breaker.
function rank(record: string) {
    let value = 42;
    for (const char of record) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
    return value >>> 0;
}

export function splitTrips(csv: string) {
    const rows = csvParse(csv, row => {
        const key = Object.values(row).join(',');
        return { row, key, rank: rank(key) };
    });
    rows.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));
    const features = rows.map(({ row }) => {
        const coordinates: [number, number] = [+row.pickup_lon, +row.pickup_lat];
        const [x, y] = lonLatToCrs('EPSG:32618', ...coordinates);
        const [u, v] = lonLatToCrs('EPSG:32618', +row.dropoff_lon, +row.dropoff_lat);
        return {
            type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates },
            properties: {
                ...row, km: Math.hypot(x - u, y - v) / 1000,
                peak: Number(+row.hour >= 16 && +row.hour < 20), long: Number(+row.duration_sec >= 900),
            },
        };
    });
    const source = ensureAutkIds({ type: 'FeatureCollection' as const, features });
    const n = Math.floor(features.length / 5);
    return {
        training: { ...source, features: source.features.slice(n) },
        testing: { ...source, features: source.features.slice(0, n) },
    };
}

type Pickup = { autkId: AutkId; geometry: Point };
export function groupPickups(zones: Neighborhoods, pickups: Pickup[]) {
    const groups = new Map<AutkId, Set<AutkId>>();
    for (const zone of ensureAutkIds(zones).features) {
        const { minLon, minLat, maxLon, maxLat } = computeBoundingBox(zone.geometry)!;
        const ids = new Set<AutkId>();
        for (const pickup of pickups) {
            const [x, y] = pickup.geometry.coordinates;
            if (x >= minLon && x <= maxLon && y >= minLat && y <= maxLat &&
                pointInGeometry([x, y], zone.geometry)) ids.add(pickup.autkId);
        }
        if (ids.size) groups.set(zone.autkId, ids);
    }
    return groups;
}

export function classifier(csv: string, signal: AbortSignal) {
    const { training, testing } = splitTrips(csv);
    const engine = new AutkComputeEngine();
    const prevalence = training.features.reduce((sum, f) => sum + f.properties.long, 0) / training.features.length;
    const baseline = testing.features.reduce((sum, f) => sum + (prevalence - f.properties.long) ** 2, 0) / testing.features.length;
    registerAlgorithm({
        name: 'gallery.brier', inputs: ['probability', 'actual'], outputWidth: 0,
        async execute({ gpu, input }) {
            const squared = await gpu.mapRows({
                inputs: [input], cols: 1, body: 'let d = x0[0] - x0[1]; return d * d;',
            });
            return { metrics: { brier: await gpu.reduce(squared, 'mean') } };
        },
    });
    signal.addEventListener('abort', () => unregisterAlgorithm('gallery.brier'), { once: true });

    async function predict(logistic: boolean, peak: boolean) {
        const model = await engine.pipeline([
            { algorithm: 'min-max' },
            {
                algorithm: logistic ? 'logistic-regression' : 'ridge-regression',
                resultField: 'estimate',
                parameters: logistic ? { output: 'probability', maxIterations: 900 } : { alpha: 1 },
            },
        ]).fit({ collection: training, attributes: peak ? ['km', 'peak'] : ['km'], target: 'long', signal });
        const predicted = await model.predict(testing, signal);
        const features = ensureAutkIds(predicted).features.map(f => {
            const actual = Number(f.properties!.long);
            // Limit ridge estimates to the probability interval.
            const probability = Math.min(1, Math.max(0, Number(f.properties!.compute.estimate)));
            return { ...f, properties: { ...f.properties, actual, probability, error: probability - actual } };
        });
        const collection = { ...predicted, features };
        const { metrics } = await engine.run({
            algorithm: 'gallery.brier', collection, attributes: ['probability', 'actual'], signal,
        });
        return { collection, brier: Number(metrics.brier) };
    }
    return { testing, baseline, predict };
}

export type Prediction = Awaited<ReturnType<ReturnType<typeof classifier>['predict']>>;

export function calibration(rides: Prediction['collection']['features']) {
    const bins = Array.from({ length: 10 }, (_, i) => ({
        range: i * 10 + '–' + (i + 1) * 10 + '%', predicted: 0, observed: 0, sourceAutkIds: [] as AutkId[],
    }));
    for (const { autkId, properties: p } of rides) {
        const bin = bins[Math.min(9, Math.floor(p.probability * 10))];
        bin.predicted += p.probability;
        bin.observed += p.actual;
        bin.sourceAutkIds.push(autkId);
    }
    const features = bins.filter(b => b.sourceAutkIds.length).map(b => {
        const count = b.sourceAutkIds.length;
        return {
            type: 'Feature' as const, geometry: null,
            properties: { ...b, count, predicted: 100 * b.predicted / count, observed: 100 * b.observed / count },
        };
    });
    return ensureAutkIds({ type: 'FeatureCollection' as const, features });
}
