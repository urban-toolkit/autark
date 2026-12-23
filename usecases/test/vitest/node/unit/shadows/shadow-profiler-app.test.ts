import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ShadowsApp } from '../../../../../src/shadows/src/app';
import { NO_DAYLIGHT, computeAreaShadows } from '../../../../../src/shadows/src/compute-shadow';
import { accumulateSourceAttributionAsync } from '../../../../../src/shadows/src/compute-attribution';

// The app with its GPU work, map and data stubbed: these tests cover only how runs meet scene edits.
vi.mock('../../../../../src/shadows/src/map', () => ({ ShadowsMap: class {} }));
vi.mock('../../../../../src/shadows/src/db', () => ({ ShadowsData: class {} }));
vi.mock('../../../../../src/shadows/src/compute-shadow', async original => ({
    ...await original<typeof import('../../../../../src/shadows/src/compute-shadow')>(),
    computeAreaShadows: vi.fn(),
}));
vi.mock('../../../../../src/shadows/src/compute-attribution', () => ({ accumulateSourceAttributionAsync: vi.fn() }));
vi.mock('../../../../../src/shadows/src/geometry', () => ({
    prepareShadowScene: (buildings: { name: string }) => ({ origin: [0, 0, 0], triangles: [buildings.name] }),
}));
vi.mock('../../../../../src/shadows/src/grid', () => ({
    buildPreviewGrid: () => ({ receivers: [[0, 0, 0]] }),
    gridSunDirection: () => [0, 0.5, 0.8],
}));
vi.mock('../../../../../src/shadows/src/metrics', async original => ({
    ...await original<typeof import('../../../../../src/shadows/src/metrics')>(),
    buildRoiMask: () => ({ mask: [1], cellAreaM2: 1 }),
}));

const baseline = { name: 'baseline', type: 'FeatureCollection', features: [] };
const edited = { name: 'edited', type: 'FeatureCollection', features: [] };

/** An app showing the edited scene, as after adding a tower. */
function editedApp() {
    const map = { setBuildingPicking: vi.fn(), setRoiTool: vi.fn(), showScenarioDiff: vi.fn(), clearScenarioDiff: vi.fn(), updateBuildingsGeometry: vi.fn(), showBuildingAttribution: vi.fn() };
    const app = new ShadowsApp() as any;
    Object.assign(app, {
        map,
        data: { db: { getWorkspaceConfiguration: () => ({ crs: 'EPSG:3857' }) } },
        areaBounds: [-74.02, 40.70, -73.97, 40.74],
        baselineBuildings: baseline,
        buildings: edited,
        scenarioEdits: [{ kind: 'add' }],
        scenarioRevision: 1,
        roiPolygon: [[0, 0], [1, 0], [1, 1], [0, 0]],
    });
    return { app, map };
}

/** A computation that finishes when the test says so. */
function pending<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return { promise, resolve };
}

const areaResult = () => ({ raster: { features: [{ properties: { gross: new Float32Array(1) } }], bbox: [0, 0, 1, 1] }, buildings: [], validMinutes: 60 });

describe('runs started before a scene edit', () => {
    beforeEach(() => vi.clearAllMocks());

    it('a preview of the edited scene, reset during the run, is neither cached as the baseline nor shown', async () => {
        const { app } = editedApp();
        const run = pending<any>();
        vi.mocked(computeAreaShadows).mockReturnValueOnce(run.promise);
        const preview = app.showAccrualPreview('2024-06-21T08:00', 4, 1, 'gross');
        app.resetScenarioEdits();
        run.resolve(areaResult());
        expect(await preview).toBeUndefined();
        expect(app.baselineQueryCache.size).toBe(0);
        expect(app.lastPreview).toBeUndefined();
    });

    it('drops a comparison when the proposal is reset during the final display phase', async () => {
        const { app, map } = editedApp();
        vi.mocked(computeAreaShadows).mockResolvedValueOnce(areaResult() as any).mockResolvedValueOnce(areaResult() as any);
        const diff = await app.compareScenario('2024-06-21T08:00', 4, 1, 'gross', {
            onPhase: () => app.resetScenarioEdits(),
        });
        expect(diff).toBeUndefined();
        expect(map.showScenarioDiff).not.toHaveBeenCalled();
        expect(app.getScenarioDisplayRange()).toBeUndefined();
    });

    it('a monthly profile stops and is dropped after an edit', async () => {
        const { app } = editedApp();
        const months: unknown[] = [];
        vi.mocked(computeAreaShadows).mockImplementation(async (_origin, triangles) => {
            months.push(triangles[0]);
            if (months.length === 1) app.resetScenarioEdits();
            return areaResult() as any;
        });
        expect(await app.computeMonthlyProfile(2024, '08:00', 4)).toBeUndefined();
        expect(months).toEqual(['edited']);
        expect(app.monthlyRawGrids).toBeUndefined();
    });

    it('reuses sampled areas for weight changes and drops them when the window changes', async () => {
        const { app } = editedApp();
        const result = areaResult();
        result.raster.features[0].properties.gross[0] = 120;
        vi.mocked(computeAreaShadows).mockResolvedValue(result as any);
        const onMonthlyChange = vi.fn();
        app.setCallbacks({ onMonthlyChange });
        await app.computeMonthlyProfile(2024, '08:00', 4);
        expect(onMonthlyChange.mock.calls[0][0][0].score).toBe(-0.5);
        app.setMonthlyWeights(Array(12).fill(0.5));
        expect(onMonthlyChange.mock.calls[1][0][0].score).toBe(0.25);
        app.clearMonthlyProfile();
        app.setMonthlyWeights(Array(12).fill(1));
        expect(onMonthlyChange).toHaveBeenCalledTimes(2);
        expect(computeAreaShadows).toHaveBeenCalledTimes(12);
    });

    it('a monthly profile reports a failed month instead of counting it as no shadow', async () => {
        const { app } = editedApp();
        vi.mocked(computeAreaShadows).mockRejectedValueOnce(new Error('GPU device lost'));
        await expect(app.computeMonthlyProfile(2024, '08:00', 4)).rejects.toThrow('GPU device lost');
        vi.mocked(computeAreaShadows).mockRejectedValue(new Error(NO_DAYLIGHT));
        const profile = await app.computeMonthlyProfile(2024, '08:00', 4);
        expect(profile?.samples).toHaveLength(12);
    });

    it('an attribution is not drawn on buildings that changed during the run', async () => {
        const { app, map } = editedApp();
        const run = pending<any>();
        vi.mocked(accumulateSourceAttributionAsync).mockReturnValueOnce(run.promise);
        const attribution = app.computeRoiAttribution('2024-06-21T08:00', 4, 1, 'overlap');
        app.resetScenarioEdits();
        run.resolve({ contributions: [], unionShadowedAreaM2: 0 });
        expect(await attribution).toBeUndefined();
        expect(map.showBuildingAttribution).not.toHaveBeenCalled();
    });
});

describe('restoration and cancellation', () => {
    it('does not publish a preview aborted during its final display phase', async () => {
        const { app } = editedApp();
        app.refreshDisplayAndMetrics = vi.fn();
        vi.mocked(computeAreaShadows).mockResolvedValueOnce(areaResult() as any);
        const controller = new AbortController();
        await expect(app.showAccrualPreview('2024-06-21T08:00', 4, 1, 'gross', {
            signal: controller.signal,
            onPhase: () => controller.abort(),
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(app.refreshDisplayAndMetrics).not.toHaveBeenCalled();
    });

    it('does not publish attribution aborted during its final display phase', async () => {
        const { app, map } = editedApp();
        vi.mocked(accumulateSourceAttributionAsync).mockResolvedValueOnce({ contributions: [], unionShadowedAreaM2: 0 } as any);
        const controller = new AbortController();
        await expect(app.computeRoiAttribution('2024-06-21T08:00', 4, 1, 'overlap', {
            signal: controller.signal,
            onPhase: () => controller.abort(),
        })).rejects.toMatchObject({ name: 'AbortError' });
        expect(map.showBuildingAttribution).not.toHaveBeenCalled();
    });

    it('keeps an unanchored drawing and a rejected edit out of the committed scene', () => {
        const { app, map } = editedApp();
        const original = { type: 'FeatureCollection', features: [{ id: 'a', properties: { height: 10 } }] };
        app.baselineBuildings = app.buildings = original;
        app.scenarioEdits = [];
        app.lastScenarioDiff = { removedMax: 5, addedMax: 10 };
        expect(() => app.startVacantLotDraw([{ height: 60, width: 100, depth: 100 }])).toThrow(/cleared site/);
        app.setRoiTool('none');
        expect(() => app.addScenarioEdit({ kind: 'replace', sourceId: 'a', heightMeters: -1 })).toThrow();
        expect(app.scenarioRevision).toBe(1);
        expect(app.buildings).toBe(original);
        expect(app.scenarioEdits).toEqual([]);
        expect(app.getScenarioDisplayRange()).toEqual({ removedMax: 5, addedMax: 10 });
        expect(map.updateBuildingsGeometry).not.toHaveBeenCalled();

        app.lastPreview = {};
        app.monthlyRawGrids = {};
        app.monthlyAreasM2 = [10];
        const edit = { kind: 'replace', sourceId: 'a', heightMeters: 42 };
        app.addScenarioEdit(edit);
        edit.heightMeters = 99;
        expect(app.getScenarioDisplayRange()).toBeUndefined();
        app.setScenarioDisplayRange(20, 20);
        expect(map.showScenarioDiff).not.toHaveBeenCalled();
        expect(app.lastPreview).toBeUndefined();
        expect(app.monthlyRawGrids).toBeUndefined();
        expect(app.monthlyAreasM2).toBeUndefined();
        expect(app.scenarioEdits[0].heightMeters).toBe(42);
        expect(app.buildings.features[0].properties.height).toBe(42);
        expect(original.features[0].properties.height).toBe(10);
        app.resetScenarioEdits();
        expect(app.buildings).toBe(original);
    });

    it('replays edits targeting a building added earlier in the scenario', () => {
        const { app } = editedApp();
        app.baselineBuildings = { type: 'FeatureCollection', features: [] };
        const addition = {
            kind: 'add', sourceId: 'proposed-tower-1', heightMeters: 80,
            blocks: [{ height: 80, width: 100, depth: 100 }],
            footprint: [[-74, 40.71], [-73.99, 40.71], [-73.99, 40.72], [-74, 40.71]],
        };
        const demolition = { kind: 'demolish', sourceId: addition.sourceId };
        const raised = { kind: 'replace', sourceId: addition.sourceId, heightMeters: 105 };
        const revised = app.setScenarioEdits([addition, raised]);
        expect(revised.applied).toHaveLength(1);
        expect(revised.applied[0]).toMatchObject({ kind: 'add', footprint: addition.footprint, heightMeters: 105 });
        expect(app.buildings.features[0].properties.height).toBe(105);
        const restored = app.setScenarioEdits([addition, demolition]);
        expect(restored.applied).toEqual([]);
        expect(restored.skippedIds).toEqual([]);
        expect(app.buildings.features).toHaveLength(0);
    });
});
