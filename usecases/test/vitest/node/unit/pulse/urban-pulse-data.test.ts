import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
    extractLocalCalendarBins,
    fetchEventsCsvText,
    fetchManifest,
    fetchPulseDataset,
    parseEventsCsv,
    parseManifest,
    parsePulseDataset,
    pulsesToFeatureCollection,
} from '../../../../../src/pulse/data';

const FIXTURES_DIR = path.resolve(__dirname, '../../../../fixtures/pulse');

function readJson(filename: string): unknown {
    return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, filename), 'utf8'));
}

function readText(filename: string): string {
    return fs.readFileSync(path.join(FIXTURES_DIR, filename), 'utf8');
}

describe('Urban Pulse manifest and pulse fixtures', () => {
    it('keeps the projected search radius when loading older v1 manifests', () => {
        const raw = readJson('manifest.json') as { heatmap: Record<string, number> };
        const { nearDistanceMapUnits, ...heatmap } = raw.heatmap;
        const legacy = { ...raw, heatmap: { ...heatmap, nearDistanceMeters: nearDistanceMapUnits } };
        expect(parseManifest(legacy).heatmap.nearDistanceMapUnits).toBe(650);
    });

    it('loads the NYC and SF manifest and adapts legacy [lat, lon] pulse coordinates to GeoJSON [lon, lat]', () => {
        const manifest = parseManifest(readJson('manifest.json'));
        expect(manifest.datasets.map((d) => d.id)).toEqual(['nyc', 'sf']);

        const nycRaw = readJson(manifest.datasets[0].pulseFile) as { features: Array<{ id: number; latLng: [number, number] }> };
        const sfRaw = readJson(manifest.datasets[1].pulseFile) as { features: Array<{ id: number; latLng: [number, number] }> };

        const nycPulses = parsePulseDataset(manifest.datasets[0], nycRaw);
        const sfPulses = parsePulseDataset(manifest.datasets[1], sfRaw);

        expect(nycPulses.length).toBeGreaterThanOrEqual(6);
        expect(sfPulses.length).toBeGreaterThanOrEqual(6);

        // Overlapping source IDs (e.g. 1) produce distinct dataset-qualified IDs.
        expect(nycPulses[0].sourceId).toBe(sfPulses[0].sourceId);
        expect(nycPulses[0].id).toBe(`nyc:${nycPulses[0].sourceId}`);
        expect(sfPulses[0].id).toBe(`sf:${sfPulses[0].sourceId}`);
        expect(nycPulses[0].id).not.toBe(sfPulses[0].id);

        // Legacy latLng [lat, lon] is flipped to GeoJSON [lon, lat].
        const firstRaw = nycRaw.features[0];
        expect(nycPulses[0].lonLat).toEqual([firstRaw.latLng[1], firstRaw.latLng[0]]);

        const fc = pulsesToFeatureCollection(nycPulses);
        expect(fc.features[0].geometry.coordinates).toEqual([firstRaw.latLng[1], firstRaw.latLng[0]]);
        expect(fc.features[0].properties?.pulseId).toBe(nycPulses[0].id);

        // All three periodic resolutions are present with legacy bin counts.
        expect(nycPulses[0].beats.hour?.fn).toHaveLength(24);
        expect(nycPulses[0].beats.dayOfWeek?.fn).toHaveLength(7);
        expect(nycPulses[0].beats.month?.fn).toHaveLength(12);
    });

    it('fetches dataset assets under the app base URL', async () => {
        const dataUrl = '/demo/data/pulse';
        const responses = new Map([
            [`${dataUrl}/manifest.json`, readText('manifest.json')],
            [`${dataUrl}/nyc-features.json`, readText('nyc-features.json')],
            [`${dataUrl}/nyc-events.csv`, readText('nyc-events.csv')],
        ]);
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
            const data = responses.get(String(url));
            return data === undefined ? new Response(null, { status: 404 }) : new Response(data);
        });
        try {
            const { datasets: [nyc] } = await fetchManifest(dataUrl, 'manifest.json');
            expect((await fetchPulseDataset(dataUrl, nyc))[0].datasetId).toBe('nyc');
            expect(parseEventsCsv(await fetchEventsCsvText(dataUrl, nyc), nyc).eventCount).toBeGreaterThan(0);
        } finally {
            fetchMock.mockRestore();
        }
    });

    it('parses raw event CSVs and preserves the documented empty hour bins', () => {
        const manifest = parseManifest(readJson('manifest.json'));
        const nycEvents = parseEventsCsv(readText(manifest.datasets[0].eventsFile), manifest.datasets[0]);
        const sfEvents = parseEventsCsv(readText(manifest.datasets[1].eventsFile), manifest.datasets[1]);

        expect(nycEvents.eventCount).toBeGreaterThan(100);
        expect(sfEvents.eventCount).toBeGreaterThan(100);

        // Documented empty bin: 04:00 local in both cities; 03:00 empty in SF only.
        expect(nycEvents.countsByBin.hour[4]).toBe(0);
        expect(sfEvents.countsByBin.hour[4]).toBe(0);
        expect(nycEvents.countsByBin.hour[3]).toBeGreaterThan(0);
        expect(sfEvents.countsByBin.hour[3]).toBe(0);

        // Non-empty midday bins exist in both cities.
        expect(nycEvents.countsByBin.hour[14]).toBeGreaterThan(0);
        expect(sfEvents.countsByBin.hour[14]).toBeGreaterThan(0);
    });

    it('computes IANA local calendar bins accurately across DST transitions and Monday-first / January-first order', () => {
        // 2025-01-06 is Monday in EST (UTC-5): 04:30 UTC -> Sunday Jan 5, 23:30 EST (dow=6, hour=23, month=0)
        expect(extractLocalCalendarBins('2025-01-06T04:30:00Z', 'America/New_York')).toEqual({
            hour: 23,
            dayOfWeek: 6,
            month: 0,
        });
        // 2025-07-07 is Monday in EDT (UTC-4): 18:15 UTC -> Monday Jul 7, 14:15 EDT (dow=0, hour=14, month=6)
        expect(extractLocalCalendarBins('2025-07-07T18:15:00Z', 'America/New_York')).toEqual({
            hour: 14,
            dayOfWeek: 0,
            month: 6,
        });
        // Same UTC instant in San Francisco PDT (UTC-7) -> Monday Jul 7, 11:15 PDT
        expect(extractLocalCalendarBins('2025-07-07T18:15:00Z', 'America/Los_Angeles')).toEqual({
            hour: 11,
            dayOfWeek: 0,
            month: 6,
        });
    });

    it('rejects invalid coordinates, ranks, and malformed beat arrays with dataset-specific errors', () => {
        const manifest = parseManifest(readJson('manifest.json'));
        const nyc = manifest.datasets[0];
        const valid = (readJson('nyc-features.json') as { features: Record<string, unknown>[] }).features[0];

        expect(() => parsePulseDataset(nyc, [{ ...valid, latLng: [95, -73.98] }]))
            .toThrow(/New York City.*out of WGS84 range/);

        expect(() => parsePulseDataset(nyc, [{ ...valid, overallRank: Number.NaN }]))
            .toThrow(/New York City.*overallRank/);

        expect(() => parsePulseDataset(nyc, [{
            ...valid,
            beats: {
                hour: {
                    fn: new Array(23).fill(0.5),
                    maxTime: new Array(24).fill(0),
                    sigMaxTime: new Array(24).fill(0),
                },
            },
        }])).toThrow(/New York City.*beats\.hour\.fn.*length 24/);

        expect(() => parsePulseDataset(nyc, [{
            ...valid,
            beats: {
                dayOfWeek: {
                    fn: new Array(7).fill(0.5),
                    maxTime: [0, 0, 0, 0, 0, 0, 0],
                    sigMaxTime: [1, 0, 0, 0, 0, 0, 0],
                },
            },
        }])).toThrow(/New York City.*sigMaxTime\[0\] is 1 while maxTime\[0\] is 0/);
    });

    it('rejects raw event CSVs whose coordinates fall completely outside the dataset bounds', () => {
        const manifest = parseManifest(readJson('manifest.json'));
        const nyc = manifest.datasets[0];
        const sfCsv = readText(manifest.datasets[1].eventsFile);

        expect(() => parseEventsCsv(sfCsv, nyc))
            .toThrow(/New York City.*none of the raw events fall inside the dataset bounds/);
    });
});
