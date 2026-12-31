import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds, lonLatToCrs, type AutkId } from '@urban-toolkit/autk-core';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';

type Trip = {
    pickup: number; dropoff: number; hour: number;
    speed: number; minutes: number; circuity: number;
    logSpeed: number; logMinutes: number; logCircuity: number;
};

function prepareTrips(csv: string) {
    const features = csvParse(csv, row => {
        const [x, y] = lonLatToCrs('EPSG:32618', +row.px, +row.py);
        const [u, v] = lonLatToCrs('EPSG:32618', +row.dx, +row.dy);
        const direct = Math.hypot(u - x, v - y) / 1000;
        const km = +row.distance * 1.609344;
        const minutes = +row.duration / 60;
        const speed = km * 60 / minutes;
        const circuity = km / direct;
        // Very short endpoint distances make the ratio unstable.
        if (!(direct >= 0.5 && circuity >= 0.9 && circuity < 4 && speed >= 2 && speed <= 100)) return null;
        return {
            type: 'Feature' as const, geometry: null,
            properties: {
                pickup: +row.pu_nbhd, dropoff: +row.do_nbhd, hour: +row.hour,
                speed, minutes, circuity,
                logSpeed: Math.log(speed), logMinutes: Math.log(minutes), logCircuity: Math.log(circuity),
            },
        };
    });
    const collection: FeatureCollection<null, Trip> = { type: 'FeatureCollection', features };
    return ensureAutkIds(collection);
}

function group() {
    const hourly = Array.from({ length: 24 }, () => [] as AutkId[]);
    return { hourly, size: 0, speed: 0, minutes: 0, circuity: 0, name: '', color: '#000000' as `#${string}` };
}
export type Profile = ReturnType<typeof group>;

function population() {
    return { count: 0, hours: Array<number>(24).fill(0), members: new Map<Profile, AutkId[][]>() };
}
export type Population = ReturnType<typeof population>;
export type Endpoint = 'pickup' | 'dropoff';

function summarizeTrips(labeled: FeatureCollection<null>) {
    const profiles = Array.from({ length: 4 }, group);
    const city = population();
    const areas = { pickup: new Map<number, Population>(), dropoff: new Map<number, Population>() };
    for (const trip of ensureAutkIds(labeled).features) {
        const p = trip.properties!;
        const profile = profiles[p.compute.cluster];
        profile.size++;
        profile.speed += p.speed;
        profile.minutes += p.minutes;
        profile.circuity += p.circuity;
        profile.hourly[p.hour].push(trip.autkId);
        city.hours[p.hour]++;
        city.count++;
        for (const endpoint of ['pickup', 'dropoff'] as const) {
            const key = p[endpoint];
            if (key === 0) continue; // TaxiVis uses 0 for an unmatched neighborhood.
            const table = areas[endpoint];
            if (!table.has(key)) table.set(key, population());
            const area = table.get(key)!;
            area.count++;
            area.hours[p.hour]++;
            if (!area.members.has(profile)) area.members.set(profile, Array.from({ length: 24 }, () => []));
            area.members.get(profile)![p.hour].push(trip.autkId);
        }
    }
    for (const profile of profiles) {
        if (!profile.size) throw new Error('Expected four nonempty trip profiles.');
        profile.speed /= profile.size;
        profile.minutes /= profile.size;
        profile.circuity /= profile.size;
        city.members.set(profile, profile.hourly);
    }
    // Labels describe the fitted means of this sample. Cluster numbers are arbitrary.
    const remaining = new Set(profiles);
    function take(name: string, color: Profile['color'], score: (g: Profile) => number) {
        const profile = [...remaining].reduce((a, b) => score(a) > score(b) ? a : b);
        remaining.delete(profile);
        profile.name = name;
        profile.color = color;
        return profile;
    }
    const indirect = take('Indirect', '#7352a2', g => g.circuity);
    const slow = take('Slow', '#c55723', g => -g.speed);
    const long = take('Long & fast', '#245cb5', g => g.minutes);
    const short = take('Short & quick', '#087d79', g => -g.minutes);
    return { profiles: [short, slow, long, indirect], city, areas };
}

export async function clusterTrips(csv: string, signal: AbortSignal) {
    const collection = prepareTrips(csv);
    const engine = new AutkComputeEngine();
    const pipeline = engine.pipeline([
        { algorithm: 'standardize' },
        { algorithm: 'kmeans', parameters: { k: 4, seed: 42 }, resultField: 'cluster' },
    ]);
    const attributes = ['logSpeed', 'logCircuity', 'logMinutes'];
    const model = await pipeline.fit({ collection, attributes, signal });
    const labeled = await model.predict(collection, signal);
    signal.throwIfAborted();
    return summarizeTrips(labeled);
}
