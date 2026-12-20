import { readFile } from 'node:fs/promises';
import type { AsyncDuckDB } from '@duckdb/duckdb-wasm';
import { expect, it, vi } from 'vitest';
import { loadDb } from '../../../autk-db/src/duckdb-node';
import { CHICAGO_AREA, CHICAGO_PBF } from '../../src/shadows/src/data';
import { prepareShadowScene } from '../../src/shadows/src/geometry';

const native = vi.hoisted(() => ({ db: undefined as AsyncDuckDB | undefined }));
vi.mock('../../../autk-db/src/duckdb', () => ({ loadDb: async () => native.db }));
import { AutkDb } from '../../../autk-db/src/db';
import { isVectorFeatureCollection } from '@urban-toolkit/autk-db';

it('prepares actual Chicago PBF buildings as a local metric shadow scene', async () => {
    const bytes = await readFile(new URL(`../../public/data/${CHICAGO_PBF}`, import.meta.url));
    native.db = await loadDb();
    const db = new AutkDb();
    vi.stubGlobal('self', globalThis);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(new Uint8Array(bytes)));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
        await db.init();
        await db.loadOsm({ pbfFileUrl: `/data/${CHICAGO_PBF}`, queryArea: CHICAGO_AREA,
            outputTableName: 'table_osm', autoLoadLayers: { layers: ['buildings'] } });
        const buildings = await db.getLayer('table_osm_buildings');
        if (!isVectorFeatureCollection(buildings)) throw new Error('Expected vector buildings.');
        expect(buildings.features.length).toBeGreaterThan(0);
        const scene = prepareShadowScene(buildings, db.getWorkspaceConfiguration().crs);
        expect(scene.triangles.length).toBeGreaterThan(0);
        expect(scene.origin[0]).toBeGreaterThan(400000);
        expect(scene.origin[1]).toBeGreaterThan(4600000);
        expect(scene.skippedBuildings).toBeLessThanOrEqual(buildings.features.length);
        expect(scene.triangles.every(triangle => triangle.sourceId.length > 0)).toBe(true);
    } finally {
        await (db as unknown as { conn?: { close(): Promise<void> } }).conn?.close();
        await native.db?.terminate(); vi.restoreAllMocks(); vi.unstubAllGlobals();
    }
}, 120_000);
