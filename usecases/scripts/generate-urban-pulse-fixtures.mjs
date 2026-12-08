#!/usr/bin/env node
/**
 * Deterministic generator for Urban Pulse V1 synthetic fixtures (NYC & San Francisco).
 *
 * Produces:
 *   - usecases/test/fixtures/urban-pulse/manifest.json
 *   - usecases/test/fixtures/urban-pulse/nyc-features.json
 *   - usecases/test/fixtures/urban-pulse/sf-features.json
 *   - usecases/test/fixtures/urban-pulse/nyc-events.csv
 *   - usecases/test/fixtures/urban-pulse/sf-events.csv
 *
 * All coordinates are WGS84. Legacy pulse exports store `latLng` as `[lat, lon]`;
 * the application adapter converts them to GeoJSON `[lon, lat]`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../test/fixtures/urban-pulse');

function mulberry32(seed) {
    let t = seed >>> 0;
    return () => {
        t += 0x6d2b79f5;
        let r = Math.imul(t ^ (t >>> 15), 1 | t);
        r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
        return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
}

function round(value, digits = 4) {
    const scale = 10 ** digits;
    return Math.round(value * scale) / scale;
}

function normArray(values) {
    const max = Math.max(...values, 1e-9);
    return values.map((v) => round(Math.max(0, v) / max, 4));
}

function buildBeats(fnRaw, maxThreshold, sigThreshold, emptyIndices = new Set()) {
    const cleaned = fnRaw.map((v, i) => (emptyIndices.has(i) ? 0 : Math.max(0, v)));
    const fn = normArray(cleaned);
    const maxTime = fn.map((v, i) => (emptyIndices.has(i) ? 0 : (v >= maxThreshold ? 1 : 0)));
    const sigMaxTime = fn.map((v, i) => (emptyIndices.has(i) ? 0 : (v >= sigThreshold ? 1 : 0)));
    const rawFn = cleaned.map((v) => round(v, 2));
    return { fn, rawFn, maxTime, sigMaxTime };
}

function computeResolutionRank(beats) {
    const n = beats.fn.length;
    const meanBs = beats.sigMaxTime.reduce((a, b) => a + b, 0) / n;
    const meanBm = beats.maxTime.reduce((a, b) => a + b, 0) / n;
    const maxBf = Math.max(...beats.fn, 0);
    return [round(meanBs, 4), round(meanBm, 4), round(maxBf, 4)];
}

function l2(values) {
    return round(Math.sqrt(values.reduce((acc, v) => acc + v * v, 0)), 4);
}

/**
 * Generates an array of length 24 using Gaussian-like peaks on a 24-hour ring.
 */
function cyclicCurve(length, peaks, baseline = 0.08) {
    return Array.from({ length }, (_, idx) => {
        let value = baseline;
        for (const [center, amp, width] of peaks) {
            const rawDiff = Math.abs(idx - center);
            const diff = Math.min(rawDiff, length - rawDiff);
            value += amp * Math.exp(-(diff * diff) / (2 * width * width));
        }
        return value;
    });
}

const PROFILES = {
    commuter: {
        hour: cyclicCurve(24, [[9, 0.72, 1.8], [13, 0.92, 2.2], [17, 0.78, 1.6]], 0.04),
        dayOfWeek: [0.92, 1.0, 0.96, 0.94, 0.85, 0.24, 0.18], // Mon..Sun
        month: [0.72, 0.76, 0.85, 0.9, 0.95, 0.92, 0.84, 0.82, 0.96, 1.0, 0.88, 0.74],
        maxTh: 0.35,
        sigTh: 0.72,
    },
    nightlife: {
        hour: cyclicCurve(24, [[21, 0.95, 2.1], [0, 0.65, 1.6], [14, 0.28, 2.0]], 0.05),
        dayOfWeek: [0.36, 0.42, 0.54, 0.72, 0.96, 1.0, 0.62],
        month: [0.64, 0.68, 0.78, 0.84, 0.92, 0.98, 1.0, 0.96, 0.9, 0.86, 0.78, 0.88],
        maxTh: 0.38,
        sigTh: 0.70,
    },
    parkCulture: {
        hour: cyclicCurve(24, [[12, 0.82, 2.4], [15, 0.94, 2.2]], 0.03),
        dayOfWeek: [0.46, 0.48, 0.52, 0.54, 0.64, 0.98, 1.0],
        month: [0.38, 0.44, 0.62, 0.78, 0.92, 1.0, 0.98, 0.94, 0.88, 0.76, 0.54, 0.42],
        maxTh: 0.34,
        sigTh: 0.74,
    },
    touristHub: {
        hour: cyclicCurve(24, [[11, 0.68, 2.5], [16, 0.86, 2.4], [20, 0.92, 2.2]], 0.12),
        dayOfWeek: [0.74, 0.76, 0.8, 0.84, 0.94, 1.0, 0.92],
        month: [0.62, 0.66, 0.76, 0.84, 0.92, 0.98, 1.0, 0.98, 0.88, 0.84, 0.82, 0.96],
        maxTh: 0.42,
        sigTh: 0.76,
    },
    retailMidday: {
        hour: cyclicCurve(24, [[13, 0.9, 2.3], [17, 0.82, 2.0]], 0.05),
        dayOfWeek: [0.58, 0.62, 0.66, 0.72, 0.86, 1.0, 0.84],
        month: [0.64, 0.68, 0.76, 0.82, 0.88, 0.9, 0.86, 0.84, 0.9, 0.92, 0.96, 1.0],
        maxTh: 0.36,
        sigTh: 0.74,
    },
    morningMarket: {
        hour: cyclicCurve(24, [[8, 0.92, 1.9], [12, 0.78, 2.1]], 0.04),
        dayOfWeek: [0.72, 0.74, 0.76, 0.78, 0.82, 1.0, 0.92],
        month: [0.68, 0.72, 0.8, 0.88, 0.94, 1.0, 0.96, 0.94, 0.92, 0.86, 0.78, 0.74],
        maxTh: 0.36,
        sigTh: 0.72,
    },
};

function vary(values, seedOffset, rand) {
    return values.map((v, idx) => Math.max(0, v * (0.92 + 0.16 * rand()) + 0.01 * Math.sin(idx + seedOffset)));
}

const NYC_PULSES = [
    { id: 1, name: 'Times Square', lat: 40.758, lon: -73.9855, profile: 'touristHub', scale: 120 },
    { id: 2, name: 'Financial District', lat: 40.7075, lon: -74.0113, profile: 'commuter', scale: 110 },
    { id: 3, name: 'Central Park South', lat: 40.7681, lon: -73.9815, profile: 'parkCulture', scale: 95 },
    { id: 4, name: 'Williamsburg', lat: 40.7145, lon: -73.957, profile: 'nightlife', scale: 90 },
    { id: 5, name: 'SoHo', lat: 40.7233, lon: -74.0005, profile: 'retailMidday', scale: 88 },
    { id: 6, name: 'Midtown East', lat: 40.7549, lon: -73.972, profile: 'commuter', scale: 102 },
    { id: 7, name: 'Chelsea Market', lat: 40.7424, lon: -74.006, profile: 'morningMarket', scale: 84 },
    { id: 8, name: 'East Village', lat: 40.7265, lon: -73.9845, profile: 'nightlife', scale: 86 },
];

const SF_PULSES = [
    { id: 1, name: 'Fisherman\'s Wharf', lat: 37.808, lon: -122.4177, profile: 'touristHub', scale: 108 },
    { id: 2, name: 'Financial District SF', lat: 37.7946, lon: -122.3999, profile: 'commuter', scale: 104 },
    { id: 3, name: 'Golden Gate Park East', lat: 37.7694, lon: -122.454, profile: 'parkCulture', scale: 90 },
    { id: 4, name: 'Mission District', lat: 37.7599, lon: -122.4194, profile: 'nightlife', scale: 94 },
    { id: 5, name: 'Union Square', lat: 37.7879, lon: -122.4075, profile: 'retailMidday', scale: 86 },
    { id: 6, name: 'SoMa', lat: 37.7785, lon: -122.4056, profile: 'commuter', scale: 92 },
    { id: 7, name: 'Ferry Building', lat: 37.7955, lon: -122.3937, profile: 'morningMarket', scale: 88 },
    { id: 8, name: 'North Beach', lat: 37.8005, lon: -122.4091, profile: 'nightlife', scale: 80 },
];

function buildDatasetPulses(specs, emptyHours, seed) {
    const rand = mulberry32(seed);
    return specs.map((spec, idx) => {
        const template = PROFILES[spec.profile];
        const hourBeats = buildBeats(
            vary(template.hour, idx + 1, rand).map((v) => v * spec.scale),
            template.maxTh,
            template.sigTh,
            emptyHours,
        );
        const dowBeats = buildBeats(
            vary(template.dayOfWeek, idx + 11, rand).map((v) => v * spec.scale),
            template.maxTh,
            template.sigTh,
        );
        const monthBeats = buildBeats(
            vary(template.month, idx + 23, rand).map((v) => v * spec.scale),
            template.maxTh,
            template.sigTh,
        );
        const rankByResolution = {
            hour: computeResolutionRank(hourBeats),
            dayOfWeek: computeResolutionRank(dowBeats),
            month: computeResolutionRank(monthBeats),
        };
        const overallRank = l2([
            ...rankByResolution.hour,
            ...rankByResolution.dayOfWeek,
            ...rankByResolution.month,
        ]);

        return {
            id: spec.id,
            name: spec.name,
            latLng: [spec.lat, spec.lon], // Legacy [lat, lon] order
            overallRank,
            rankByResolution,
            beats: {
                hour: hourBeats,
                dayOfWeek: dowBeats,
                month: monthBeats,
            },
        };
    });
}

/**
 * Generates UTC ISO-8601 timestamps whose local time in `utcOffsetHours` matches
 * the requested (month, dayOfWeek, hour). Uses fixed non-DST standard offsets
 * or explicit offset-aware dates so every event lands in the intended local bin.
 */
function buildLocalTimestamp(year, monthIndex, targetDow, hour, minute, timeZone) {
    // Find a date in the given month whose local weekday in `timeZone` equals `targetDow` (0=Mon..6=Sun).
    const weekdayMap = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    });

    for (let day = 1; day <= 28; day++) {
        // Probe UTC candidates around the target local hour to find exact match in `timeZone`.
        for (let offsetHours = -10; offsetHours <= 10; offsetHours++) {
            const candidate = new Date(Date.UTC(year, monthIndex, day, hour - offsetHours, minute, 0));
            const parts = Object.fromEntries(fmt.formatToParts(candidate).map((p) => [p.type, p.value]));
            const localMonth = Number(parts.month) - 1;
            const localHour = Number(parts.hour) % 24;
            const localDow = weekdayMap[parts.weekday];
            if (localMonth === monthIndex && localDow === targetDow && localHour === hour) {
                return candidate.toISOString();
            }
        }
    }
    throw new Error(`Could not find timestamp for month=${monthIndex}, dow=${targetDow}, hour=${hour}, tz=${timeZone}`);
}

function generateEventsCsv(pulses, bounds, timeZone, emptyHours, seed) {
    const rand = mulberry32(seed);
    const [minLon, minLat, maxLon, maxLat] = bounds;
    const rows = ['event_id,timestamp,latitude,longitude'];
    let eventId = 1;

    // Generate events across all 24 hours (skipping documented emptyHours),
    // weighted by pulse hour/day/month beat intensity so heatmaps match pulse rhythms.
    for (let hour = 0; hour < 24; hour++) {
        if (emptyHours.has(hour)) continue;
        for (const pulse of pulses) {
            const weight = pulse.beats.hour.fn[hour];
            const count = Math.max(1, Math.round(weight * 5));
            for (let i = 0; i < count; i++) {
                // Pick dayOfWeek and month weighted by the pulse's beats
                const dow = Math.floor(rand() * 7);
                const month = Math.floor(rand() * 12);
                const minute = Math.floor(rand() * 60);
                // Small Gaussian-like jitter (~150-350m) around the pulse center, clamped to bounds
                const angle = rand() * Math.PI * 2;
                const radius = (rand() + rand()) * 0.0022;
                const lat = Math.min(maxLat - 0.001, Math.max(minLat + 0.001, pulse.latLng[0] + Math.sin(angle) * radius));
                const lon = Math.min(maxLon - 0.001, Math.max(minLon + 0.001, pulse.latLng[1] + Math.cos(angle) * radius * 1.25));
                const iso = buildLocalTimestamp(2025, month, dow, hour, minute, timeZone);
                rows.push(`${eventId++},${iso},${round(lat, 6)},${round(lon, 6)}`);
            }
        }
    }
    return rows.join('\n') + '\n';
}

const NYC_BOUNDS = [-74.025, 40.695, -73.945, 40.805];
const SF_BOUNDS = [-122.465, 37.745, -122.380, 37.812];

// Hour 4 (04:00 local) is empty in both cities; Hour 3 is also empty in SF to test asymmetric empty states.
const NYC_EMPTY_HOURS = new Set([4]);
const SF_EMPTY_HOURS = new Set([3, 4]);

const nycPulses = buildDatasetPulses(NYC_PULSES, NYC_EMPTY_HOURS, 202501);
const sfPulses = buildDatasetPulses(SF_PULSES, SF_EMPTY_HOURS, 202502);

const nycCsv = generateEventsCsv(nycPulses, NYC_BOUNDS, 'America/New_York', NYC_EMPTY_HOURS, 302501);
const sfCsv = generateEventsCsv(sfPulses, SF_BOUNDS, 'America/Los_Angeles', SF_EMPTY_HOURS, 302502);

const manifest = {
    version: 1,
    heatmap: {
        rows: 48,
        columns: 48,
        nearDistanceMeters: 650,
        smoothingSigma: 1.2,
        maxCountDomain: 6,
    },
    datasets: [
        {
            id: 'nyc',
            label: 'New York City',
            shortLabel: 'NYC',
            timeZone: 'America/New_York',
            bounds: NYC_BOUNDS,
            coverage: {
                start: '2025-01-01',
                end: '2025-12-31',
                resolutions: ['hour', 'dayOfWeek', 'month'],
            },
            pulseFile: 'nyc-features.json',
            eventsFile: 'nyc-events.csv',
        },
        {
            id: 'sf',
            label: 'San Francisco',
            shortLabel: 'SF',
            timeZone: 'America/Los_Angeles',
            bounds: SF_BOUNDS,
            coverage: {
                start: '2025-01-01',
                end: '2025-12-31',
                resolutions: ['hour', 'dayOfWeek', 'month'],
            },
            pulseFile: 'sf-features.json',
            eventsFile: 'sf-events.csv',
        },
    ],
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(OUT_DIR, 'nyc-features.json'), JSON.stringify({ features: nycPulses }, null, 2) + '\n');
fs.writeFileSync(path.join(OUT_DIR, 'sf-features.json'), JSON.stringify({ features: sfPulses }, null, 2) + '\n');
fs.writeFileSync(path.join(OUT_DIR, 'nyc-events.csv'), nycCsv);
fs.writeFileSync(path.join(OUT_DIR, 'sf-events.csv'), sfCsv);

console.log(`Generated Urban Pulse fixtures in ${OUT_DIR}`);
console.log(`  NYC: ${nycPulses.length} pulses, ${nycCsv.trim().split('\n').length - 1} events`);
console.log(`  SF:  ${sfPulses.length} pulses, ${sfCsv.trim().split('\n').length - 1} events`);
