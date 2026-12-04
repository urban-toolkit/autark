import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MANIFEST_RELATIVE_PATH } from '../src/urban-pulse/config';
import { parseEventsCsv, parseManifest, parsePulseDataset } from '../src/urban-pulse/data';

const publicDir = path.resolve(__dirname, '../public');
const assetDir = path.join(publicDir, 'data/urban-pulse');

describe('Urban Pulse Flickr sample', () => {
    it('loads the active pulses and events within the declared coverage and bounds', () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(publicDir, MANIFEST_RELATIVE_PATH), 'utf8')));
        expect(manifest.datasets.map(dataset => dataset.id)).toEqual(['nyc', 'sf']);
        for (const [index, dataset] of manifest.datasets.entries()) {
            const pulses = parsePulseDataset(dataset, JSON.parse(fs.readFileSync(path.join(assetDir, dataset.pulseFile), 'utf8')));
            const csv = fs.readFileSync(path.join(assetDir, dataset.eventsFile), 'utf8');
            const events = parseEventsCsv(csv, dataset);
            expect(pulses).toHaveLength(index === 0 ? 135 : 129);
            expect(events.eventCount).toBe(20000);
            expect(dataset.coverage).toMatchObject({ start: '2012-01-01', end: '2014-04-30' });
            expect(events.countsByBin.month.every(count => count > 0)).toBe(true);
            const [west, south, east, north] = dataset.bounds;
            expect(pulses.every(({ lonLat: [lon, lat] }) => lon >= west && lon <= east && lat >= south && lat <= north)).toBe(true);
            expect(events.csvMatrix.slice(1).every(row => {
                const lat = Number(row[2]);
                const lon = Number(row[3]);
                if (dataset.id === 'nyc' && lat === 40.683166 && lon === -73.97375) return false;
                return lon >= west && lon <= east && lat >= south && lat <= north;
            })).toBe(true);
            if (dataset.id === 'nyc') {
                expect(pulses.some(({ lonLat: [lon, lat] }) =>
                    Math.abs(lat - 40.7587) < 0.001 && Math.abs(lon + 73.9787) < 0.001)).toBe(true);
            }
        }
    });
});
