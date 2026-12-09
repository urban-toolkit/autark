import fs from 'node:fs';
import path from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import { parseManifest } from '../../src/urban-pulse/data';
import {
    LatestBinRequester,
    UrbanPulseHeatmapEngine,
} from '../../src/urban-pulse/heatmap';
import type { HeatmapBinKey, HeatmapDbAdapter } from '../../src/urban-pulse/heatmap';

const FIXTURES_DIR = path.resolve(__dirname, '../fixtures/urban-pulse');

function createMockDbAdapter() {
    const ops: string[] = [];
    let currentWorkspace = '';
    const workspaceTables = new Map<string, Set<string>>();
    const buildCalls: Array<{ workspace: string; query: string; rows: number; columns: number }> = [];
    let lastQueryByWorkspace = new Map<string, string>();
    let failNextBuild = false;

    const adapter: HeatmapDbAdapter = {
        async init() {
            ops.push('init');
        },
        async setWorkspace(name: string) {
            currentWorkspace = name;
            ops.push(`setWorkspace:${name}`);
            if (!workspaceTables.has(name)) workspaceTables.set(name, new Set());
        },
        async loadGeojson({ outputTableName }) {
            ops.push(`loadGeojson:${currentWorkspace}:${outputTableName}`);
            workspaceTables.get(currentWorkspace)?.add(outputTableName);
        },
        async loadCsv({ outputTableName }) {
            ops.push(`loadCsv:${currentWorkspace}:${outputTableName}`);
            workspaceTables.get(currentWorkspace)?.add(outputTableName);
        },
        async rawQuery({ query, output }) {
            ops.push(`rawQuery:${currentWorkspace}:${output.tableName}:${query}`);
            lastQueryByWorkspace.set(currentWorkspace, query);
            workspaceTables.get(currentWorkspace)?.add(output.tableName);
        },
        async buildHeatmap({ outputTableName, grid }) {
            if (failNextBuild) {
                failNextBuild = false;
                throw new Error('Simulated heatmap failure');
            }
            const query = lastQueryByWorkspace.get(currentWorkspace) ?? '';
            buildCalls.push({
                workspace: currentWorkspace,
                query,
                rows: grid.rows,
                columns: grid.columns,
            });
            ops.push(`buildHeatmap:${currentWorkspace}:${outputTableName}:${grid.rows}x${grid.columns}`);
        },
        async getRaster(): Promise<FeatureCollection<null>> {
            const query = lastQueryByWorkspace.get(currentWorkspace) ?? '';
            const isEmpty = query.includes('local_hour = 4');
            const band = new Float32Array(48 * 48);
            if (!isEmpty) {
                band[0] = 5;
                band[10] = 12;
            }
            return {
                type: 'FeatureCollection',
                features: [{
                    type: 'Feature',
                    geometry: null,
                    properties: {
                        width: 48,
                        height: 48,
                        band_1: band,
                    },
                }],
            };
        },
        async removeLayer(tableName: string) {
            ops.push(`removeLayer:${currentWorkspace}:${tableName}`);
            workspaceTables.get(currentWorkspace)?.delete(tableName);
        },
        async destroy() {
            ops.push('destroy');
        },
    };

    return {
        adapter,
        ops,
        buildCalls,
        setFailNextBuild(value: boolean) {
            failNextBuild = value;
        },
    };
}

describe('UrbanPulseHeatmapEngine', () => {
    it('initializes fixed extents before raw CSVs, serializes workspace switches, handles empty bins, and never caches revisited bins', async () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
        const nycCsv = fs.readFileSync(path.join(FIXTURES_DIR, 'nyc-events.csv'), 'utf8');
        const sfCsv = fs.readFileSync(path.join(FIXTURES_DIR, 'sf-events.csv'), 'utf8');

        const mock = createMockDbAdapter();
        const engine = new UrbanPulseHeatmapEngine(manifest.heatmap, mock.adapter);

        const nycState = await engine.loadDatasetEvents(manifest.datasets[0], nycCsv);
        const sfState = await engine.loadDatasetEvents(manifest.datasets[1], sfCsv);
        expect(nycState.available).toBe(true);
        expect(sfState.available).toBe(true);

        // Fixed extent polygon is always loaded before raw events in each workspace.
        expect(mock.ops.indexOf('loadGeojson:up_nyc:extent_bounds'))
            .toBeLessThan(mock.ops.indexOf('loadCsv:up_nyc:events_raw'));
        expect(mock.ops.indexOf('loadGeojson:up_sf:extent_bounds'))
            .toBeLessThan(mock.ops.indexOf('loadCsv:up_sf:events_raw'));

        // Concurrent requests across NYC and SF serialize cleanly onto their own workspaces.
        const [nyc14, sf14, nycEmpty] = await Promise.all([
            engine.buildBinHeatmap('nyc', 'hour', 14),
            engine.buildBinHeatmap('sf', 'hour', 14),
            engine.buildBinHeatmap('nyc', 'hour', 4),
        ]);

        expect(nyc14.eventCount).toBeGreaterThan(0);
        expect(sf14.eventCount).toBeGreaterThan(0);
        expect(nycEmpty.eventCount).toBe(0);

        const emptyBand = nycEmpty.raster.features[0].properties?.band_1 as Float32Array;
        expect(emptyBand.length).toBe(48 * 48);
        expect(emptyBand.every((v) => v === 0)).toBe(true);

        // Revisiting bin 14 recomputes rather than serving a cached raster.
        const callsBeforeRevisit = mock.buildCalls.length;
        await engine.buildBinHeatmap('nyc', 'hour', 14);
        expect(mock.buildCalls.length).toBe(callsBeforeRevisit + 1);

        // Out-of-range bin indices are rejected.
        await expect(engine.buildBinHeatmap('nyc', 'hour', 24)).rejects.toThrow(/Invalid hour bin 24/);
        await expect(engine.buildBinHeatmap('nyc', 'dayOfWeek', 7)).rejects.toThrow(/Invalid dayOfWeek bin 7/);
        await expect(engine.buildBinHeatmap('nyc', 'month', 12)).rejects.toThrow(/Invalid month bin 12/);

        await engine.destroy();
        expect(mock.ops).toContain('destroy');
    });

    it('disables the overlay with an explanation when raw events do not match the dataset', async () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
        const sfCsv = fs.readFileSync(path.join(FIXTURES_DIR, 'sf-events.csv'), 'utf8');

        const mock = createMockDbAdapter();
        const engine = new UrbanPulseHeatmapEngine(manifest.heatmap, mock.adapter);

        const state = await engine.loadDatasetEvents(manifest.datasets[0], sfCsv);
        expect(state.available).toBe(false);
        expect(state.disabledReason).toMatch(/New York City/);

        await expect(engine.buildBinHeatmap('nyc', 'hour', 14)).rejects.toThrow(/New York City/);
    });
});

describe('LatestBinRequester', () => {
    it('coalesces rapid bin changes and applies only the latest result', async () => {
        const resolvers: Array<{ key: HeatmapBinKey; resolve: (value: string) => void }> = [];
        const applied: string[] = [];
        const errors: string[] = [];

        const requester = new LatestBinRequester<string>(
            (key) => new Promise<string>((resolve) => {
                resolvers.push({ key, resolve });
            }),
            {
                onApplied: (value) => applied.push(value),
                onError: (err) => errors.push(err.message),
            },
        );

        requester.request({ resolution: 'hour', bin: 10 });
        requester.request({ resolution: 'hour', bin: 11 });
        requester.request({ resolution: 'hour', bin: 12 });

        // First request (bin 10) is in flight; bins 11 and 12 were coalesced to bin 12.
        expect(resolvers).toHaveLength(1);
        expect(resolvers[0].key.bin).toBe(10);

        // Resolving stale bin 10 must NOT invoke onApplied, and immediately starts bin 12.
        resolvers[0].resolve('bin-10');
        await vi.waitFor(() => expect(resolvers).toHaveLength(2));
        expect(applied).toEqual([]);
        expect(resolvers[1].key.bin).toBe(12);

        resolvers[1].resolve('bin-12');
        await vi.waitFor(() => expect(applied).toEqual(['bin-12']));
        expect(errors).toEqual([]);
    });
});
