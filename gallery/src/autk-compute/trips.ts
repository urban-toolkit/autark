import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds, type AutkId } from '@urban-toolkit/autk-core';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';

const predictors = [
    { label: 'Duration', attributes: ['minutes'] },
    { label: 'Distance', attributes: ['km'] },
    { label: 'Both', attributes: ['km', 'minutes'] },
];

// Mix the source trip key with a fixed seed. Reordering the CSV preserves the split.
function heldOut(id: number) {
    let x = Math.imul(id ^ 42, 0x45d9f3b);
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
    return ((x ^ (x >>> 16)) >>> 0) % 5 === 0;
}

type Ride = { km: number; minutes: number; fare: number; destination: number; test: boolean };
type Estimate = { fare: number; estimate: number; direction: string };
type Point = FeatureCollection<null, Estimate>['features'][number] & { autkId: AutkId };

function sample(csv: string) {
    const features = csvParse(csv, row => {
        const km = +row.distance * 1.609344;
        const minutes = +row.duration / 60;
        const fare = +row.fare;
        if (!(km >= 0.16 && km <= 40 && minutes >= 1 && minutes <= 90 && km * 60 / minutes <= 100 &&
            fare > 0 && fare <= 80)) return null;
        return {
            type: 'Feature' as const, geometry: null,
            properties: { km, minutes, fare, destination: +row.do_nbhd, test: heldOut(+row.id) },
        };
    });
    const collection: FeatureCollection<null, Ride> = { type: 'FeatureCollection', features };
    return ensureAutkIds(collection);
}

function score(points: Point[], median: number) {
    let signed = 0, absolute = 0, baseline = 0;
    for (const { properties: { fare, estimate } } of points) {
        signed += estimate - fare;
        absolute += Math.abs(estimate - fare);
        baseline += Math.abs(median - fare);
    }
    const n = points.length;
    return { points, bias: signed / n, mae: absolute / n, baseline: baseline / n };
}

export async function compareFares(csv: string, signal: AbortSignal) {
    const trips = sample(csv);
    const training = { ...trips, features: trips.features.filter(f => !f.properties.test) };
    const testing = { ...trips, features: trips.features.filter(f => f.properties.test) };
    const fares = training.features.map(f => f.properties.fare).sort((a, b) => a - b);
    const median = (fares[Math.floor((fares.length - 1) / 2)] + fares[Math.floor(fares.length / 2)]) / 2;
    const engine = new AutkComputeEngine();

    async function evaluate({ label, attributes }: typeof predictors[number]) {
        const model = await engine.fit({
            algorithm: 'linear-regression', collection: training, attributes,
            target: 'fare', resultField: 'estimate', signal,
        });
        const predictions = await model.predict(testing, signal);
        signal.throwIfAborted();
        const destinations = new Map<number, Point[]>();
        const all: Point[] = [];
        for (const trip of ensureAutkIds(predictions).features) {
            const { destination, fare, compute } = trip.properties!;
            const estimate: number = compute.estimate;
            const direction = estimate < fare ? 'Under' : 'Over';
            const point: Point = { type: 'Feature', geometry: null, autkId: trip.autkId, properties: { fare, estimate, direction } };
            all.push(point);
            if (!destinations.has(destination)) destinations.set(destination, []);
            destinations.get(destination)!.push(point);
        }
        const areas = new Map<number, ReturnType<typeof score>>();
        for (const [id, points] of destinations) {
            // TaxiVis uses zero for unmatched endpoints. Keep those trips in the overall scores.
            if (id !== 0 && points.length >= 30) areas.set(id, score(points, median));
        }
        return { label, overall: score(all, median), areas };
    }

    const models = [];
    for (const inputs of predictors) models.push(await evaluate(inputs));
    return { models, trainingCount: training.features.length, median };
}
