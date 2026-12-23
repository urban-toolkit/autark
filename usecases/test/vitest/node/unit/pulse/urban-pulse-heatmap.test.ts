import fs from 'node:fs';
import path from 'node:path';
import type { FeatureCollection } from 'geojson';
import { describe, expect, it, vi } from 'vitest';
import { UrbanPulseApp } from '../../../../../src/pulse/app';
import { parseManifest } from '../../../../../src/pulse/data';
import {
    LatestBinRequester,
    UrbanPulseHeatmapEngine,
} from '../../../../../src/pulse/heatmap';
import type { HeatmapBinKey, HeatmapDbAdapter } from '../../../../../src/pulse/heatmap';

const FIXTURES_DIR = path.resolve(__dirname, '../../../../fixtures/pulse');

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
    it('rejects invalid bins before DB work and recovers after a failed build', async () => {
        const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
        const mock = createMockDbAdapter();
        const engine = new UrbanPulseHeatmapEngine(manifest.heatmap, mock.adapter);
        await engine.loadDatasetEvents(manifest.datasets[0], fs.readFileSync(path.join(FIXTURES_DIR, 'nyc-events.csv'), 'utf8'));
        const before = [...mock.ops];
        for (const bin of [-1, 0.5, 24, NaN]) {
            await expect(engine.buildBinHeatmap('nyc', 'hour', bin)).rejects.toThrow(/Invalid hour bin/);
        }
        await expect(engine.buildBinHeatmap('nyc', 'unknown' as 'hour', 0)).rejects.toThrow(/Invalid resolution/);
        expect(mock.ops).toEqual(before);
        mock.setFailNextBuild(true);
        await expect(engine.buildBinHeatmap('nyc', 'hour', 14)).rejects.toThrow(/Simulated/);
        await expect(engine.buildBinHeatmap('nyc', 'hour', 14)).resolves.toMatchObject({ bin: 14 });
        await engine.destroy();
    });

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


it.each(['change', 'close'])('handles %s during the initial heatmap read', async action => {
    vi.stubGlobal('fetch', async (url: string) =>
        new Response(fs.readFileSync(path.join(FIXTURES_DIR, path.basename(url)), 'utf8')));
    const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')));
    const mock = createMockDbAdapter();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const read = mock.adapter.getRaster.bind(mock.adapter);
    const first = vi.spyOn(mock.adapter, 'getRaster').mockImplementationOnce(async (...args) => {
        await gate;
        return read(...args);
    });
    const app = new UrbanPulseApp();
    const applyHeatmap = vi.fn();
    try {
        const ready = app.init({
            canvases: [{} as HTMLCanvasElement, {} as HTMLCanvasElement],
            heatmapEngine: new UrbanPulseHeatmapEngine(manifest.heatmap, mock.adapter),
            createMap: () => ({
                init: async () => {}, applyHeatmap, onSelection: vi.fn(), onHover: vi.fn(),
                onRegionsChanged: vi.fn(), hasBasemap: () => false, setHeatmapVisible: vi.fn(),
                setBasemapVisible: () => false, setVisiblePulses: vi.fn(), setHover: vi.fn(), destroy: vi.fn(),
            }),
        });
        await vi.waitFor(() => expect(first).toHaveBeenCalledOnce());
        app.setBin(12);
        app.setBin(0);
        const closing = action === 'close' ? app.destroy() : undefined;
        release();
        await Promise.all([ready, closing]);
        if (action === 'close') {
            expect(applyHeatmap).not.toHaveBeenCalled();
        } else {
            expect(applyHeatmap).toHaveBeenCalledTimes(2);
            for (const { overlay } of app.getSnapshot().views) {
                expect(overlay).toMatchObject({ displayedBin: { bin: 0 }, busy: false });
            }
        }
    } finally {
        release();
        await app.destroy();
        vi.unstubAllGlobals();
    }
});

it('ignores obsolete failures even when the user returns to the initial bin', async () => {
    const onError = vi.fn();
    const onApplied = vi.fn();
    const onBusyChange = vi.fn();
    const requester = new LatestBinRequester(
        vi.fn().mockRejectedValueOnce(new Error('obsolete')).mockResolvedValueOnce('fresh'),
        { onError, onApplied, onBusyChange },
    );
    const ready = requester.request({ resolution: 'hour', bin: 0 });
    requester.request({ resolution: 'hour', bin: 12 });
    requester.request({ resolution: 'hour', bin: 0 });
    await ready;
    expect(onError).not.toHaveBeenCalled();
    expect(onApplied).toHaveBeenCalledExactlyOnceWith('fresh');
    expect(onBusyChange.mock.calls).toEqual([[true], [false]]);
});
