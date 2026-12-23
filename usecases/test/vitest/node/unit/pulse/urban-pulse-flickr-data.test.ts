import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ColorMap, buildTransferContext, computeAlphaByte } from '@urban-toolkit/autk-core';
import { HEATMAP_PALETTE, HEATMAP_TRANSFER_FUNCTION, MANIFEST_RELATIVE_PATH } from '../../../../../src/pulse/config';
import { parseEventsCsv, parseManifest, parsePulseDataset } from '../../../../../src/pulse/data';

const manifestPath = path.resolve(__dirname, '../../../../../public', MANIFEST_RELATIVE_PATH);
const assetDir = path.dirname(manifestPath);

describe('Original Urban Pulse Flickr data', () => {
    it('distinguishes busy areas without obscuring the basemap', () => {
        const { heatmap } = parseManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
        const colorOf = ColorMap.getColorFunction({ type: 'sequential', colors: HEATMAP_PALETTE }, [0, heatmap.maxCountDomain]);
        const transfer = buildTransferContext([0, heatmap.maxCountDomain], HEATMAP_TRANSFER_FUNCTION);

        expect(colorOf(750)).not.toEqual(colorOf(1500));
        expect(computeAlphaByte(0, transfer)).toBe(0);
        expect(computeAlphaByte(750, transfer)).toBeLessThan(computeAlphaByte(1500, transfer));
        expect(computeAlphaByte(heatmap.maxCountDomain, transfer) / 255).toBeLessThan(0.75);
    });

    it('loads the active pulses and events within the declared coverage and bounds', () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
        expect(manifest.datasets.map(dataset => dataset.id)).toEqual(['nyc', 'sf']);
        expect(fs.readdirSync(assetDir).sort()).toEqual([
            'manifest.json', 'nyc-events.csv', 'nyc-features.json', 'provenance.json', 'sf-events.csv', 'sf-features.json',
        ]);
        for (const [index, dataset] of manifest.datasets.entries()) {
            const pulses = parsePulseDataset(dataset, JSON.parse(fs.readFileSync(path.join(assetDir, dataset.pulseFile), 'utf8')));
            const csv = fs.readFileSync(path.join(assetDir, dataset.eventsFile), 'utf8');
            const events = parseEventsCsv(csv, dataset);
            expect(pulses).toHaveLength(95);
            expect(events.eventCount).toBe(index === 0 ? 496675 : 406802);
            expect(dataset.timeZone).toBe('UTC');
            expect(dataset.coverage).toMatchObject({ start: '2010-01-01', end: index === 0 ? '2014-12-31' : '2014-12-30' });
            expect(events.countsByBin.hour[14]).toBe(index === 0 ? 35035 : 32481);
            expect(events.countsByBin.month.every(count => count > 0)).toBe(true);
            const [west, south, east, north] = dataset.bounds;
            expect(pulses.every(({ lonLat: [lon, lat] }) => lon >= west && lon <= east && lat >= south && lat <= north)).toBe(true);
            expect(events.csvMatrix.every((row, rowIndex) => {
                if (rowIndex === 0) return true;
                const [, timestamp, lat, lon] = row as [string, string, number, number];
                const day = timestamp.slice(0, 10);
                return lon >= west && lon <= east && lat >= south && lat <= north
                    && day >= dataset.coverage.start && day <= dataset.coverage.end;
            })).toBe(true);
        }
    }, 20000);
});
