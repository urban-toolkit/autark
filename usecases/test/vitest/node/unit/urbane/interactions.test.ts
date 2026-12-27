import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureCollection } from 'geojson';

const mocks = vi.hoisted(() => ({
    urbaneData: { db: { getWorkspaceConfiguration: () => ({ crs: 'EPSG:32618' }) }, nearbyBuildings: vi.fn(async buildings => buildings), nearbyRoads: vi.fn(), init: vi.fn(), loadBaseData: vi.fn(), getLayer: vi.fn(), getVectorLayer: vi.fn(), updateLayer: vi.fn(),
        joinNeighborhoodSkyExposure: vi.fn(), joinCsvIndicator: vi.fn(), getLayersMetadata: vi.fn(() => []), loadActiveBuildings: vi.fn(), removeLayer: vi.fn() },
    score: vi.fn(), impact: vi.fn(), skyImpact: vi.fn(),
    urbaneMap: { init: vi.fn(), onStyleChange: vi.fn(), onSelection: vi.fn(), highlight: vi.fn(), updateThematic: vi.fn(), showBuildings: vi.fn(), showNeighborhoods: vi.fn(),
        enableFootprintDrawing: vi.fn(), setFootprintTool: vi.fn(),
        beginImpact: vi.fn(), showImpact: vi.fn(), showSkyImpact: vi.fn(), highlightSkyImpact: vi.fn(), endImpact: vi.fn(), highlightImpact: vi.fn(), highlightImpactSite: vi.fn() },
    urbanePlots: { show: vi.fn(), updateScores: vi.fn(), setSelection: vi.fn(), setColor: vi.fn(), setColorMap: vi.fn() },
}));

vi.mock('../../../../../src/urbane/src/db', () => ({ UrbaneData: class { constructor() { return mocks.urbaneData; } } }));
vi.mock('../../../../../src/urbane/src/compute-score', () => ({ computeScore: mocks.score, SCORE_FIELD: 'compute.score',
    SKY_EXPOSURE_FIELD: 'sjoin.avg.skyExposure', DEFAULT_INVERTED_FIELDS: new Set(['sjoin.count.arrest', 'sjoin.count.noise']) }));
vi.mock('../../../../../src/urbane/src/map', () => ({ IMPACT_CONTEXT: 'impact_context', UrbaneMap: class { constructor() { return mocks.urbaneMap; } } }));
vi.mock('../../../../../src/urbane/src/compute-impact', async importOriginal => ({ ...await importOriginal<typeof import('../../../../../src/urbane/src/compute-impact')>(), computeImpact: mocks.impact }));
vi.mock('../../../../../src/urbane/src/compute-sky', async importOriginal => ({ ...await importOriginal<typeof import('../../../../../src/urbane/src/compute-sky')>(), computeRoadSkyView: async (_buildings: FeatureCollection, roads: FeatureCollection) => roads, computeSkyImpact: mocks.skyImpact }));
vi.mock('../../../../../src/urbane/src/plot', () => ({ UrbanePlots: class { constructor() { return mocks.urbanePlots; } } }));

import { UrbaneApp } from '../../../../../src/urbane/src/app';
import { parseIndicatorCsv } from '../../../../../src/urbane/src/data';

const canvas = {} as HTMLCanvasElement;
const host = {} as HTMLElement;
const onProgress = vi.fn();
const roads = (): FeatureCollection => ({ type: 'FeatureCollection', features: [{
    type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [20, 0]] }, properties: { name: 'road' },
}] });
const buildings = (): FeatureCollection => ({ type: 'FeatureCollection', features: [10, 20].map((height, autkId) => ({
    autkId,
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 0]]] }, properties: { height },
})) });

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.useRealTimers());

describe('Urbane operation state', () => {
    async function init(city = buildings()) {
        const neighborhoods: FeatureCollection = { type: 'FeatureCollection', features: [{
            type: 'Feature', autkId: 0, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { ntaname: 'Neighborhood' },
        }] };
        const loadLayer = async (name: string) => name === 'table_osm_buildings' ? city : name === 'table_osm_roads' ? roads() : neighborhoods;
        mocks.urbaneData.getLayer.mockImplementation(loadLayer);
        mocks.urbaneData.nearbyRoads.mockResolvedValue({type:'FeatureCollection', features: [
            {...roads().features[0], autkId: 0, properties: {}},
        ]});
        mocks.urbaneData.getVectorLayer.mockImplementation(loadLayer);
        mocks.score.mockImplementation(async (data: FeatureCollection) => data);
        const app = new UrbaneApp();
        await app.init({ canvas, plotDivParallel: host, plotDivTable: host, onProgress });
        app.selectedNeighIds = [0];
        return app;
    }

    it('reports the complete Manhattan startup sequence including actual OSM layers', async () => {
        const { UrbaneData } = await vi.importActual<typeof import('../../../../../src/urbane/src/db')>(
            '../../../../../src/urbane/src/db',
        );
        const data = new UrbaneData();
        const db = {
            loadOsm: async ({ onProgress, autoLoadLayers }: Parameters<typeof data.db.loadOsm>[0]) => {
                onProgress!('downloading-osm-data');
                onProgress!('processing-osm-data');
                onProgress!('processing-boundaries');
                for (const layer of autoLoadLayers.layers) onProgress!('loading-layer', layer);
                onProgress!('clipping-layers');
            },
            loadGeojson: vi.fn(), spatialQuery: vi.fn(), loadCsv: vi.fn(),
        };
        Object.assign(data, { db });
        mocks.urbaneData.loadBaseData.mockImplementationOnce(data.loadBaseData.bind(data));
        const app = await init();
        const messages = onProgress.mock.calls.map(([message]) => message);
        expect(messages).toHaveLength(app.loadSteps);
        expect(app.loadSteps).toBe(23);
        expect(messages.slice(0, 12)).toEqual([
            'Initializing spatial database…', 'Downloading the Manhattan map…', 'Reading streets and buildings…',
            'Finding the Manhattan boundary…', 'Building the surface layer…', 'Building the parks layer…',
            'Building the water layer…', 'Building the roads layer…', 'Building the buildings layer…',
            'Trimming layers to Manhattan…', 'Loading neighborhoods…', 'Matching buildings to neighborhoods…',
        ]);
        expect(db.loadCsv).toHaveBeenCalledTimes(7);
        expect(messages.slice(-4)).toEqual(['Computing road sky exposure…', 'Joining sky exposure to neighborhoods…',
            'Computing neighborhood scores…', 'Initializing map and charts…']);
    });

    it('links the active map layer, axes and controls without feeding style changes back to their source', async () => {
        const app = await init();
        app.onChange = vi.fn();
        const fromMap = mocks.urbaneMap.onStyleChange.mock.calls[0][0];
        const fromPlot = mocks.urbanePlots.show.mock.calls[0][6];
        const map = mocks.urbaneMap.updateThematic.mockClear();
        const plot = mocks.urbanePlots.setColor.mockClear();
        const field = 'sjoin.avg.skyExposure';
        fromMap('table_osm_roads', { colorAttribute: null });
        fromMap('neighborhoods', { colorAttribute: 'unknown' });
        expect(app.onChange).not.toHaveBeenCalled();
        fromMap('neighborhoods', { colorAttribute: field });
        expect(app.thematicColumn).toBe(field);
        expect(plot).toHaveBeenCalledWith(field);
        expect(map).not.toHaveBeenCalled();
        fromMap('neighborhoods', { colorAttribute: null });
        expect(app.thematicColumn).toBe('none');
        const colorMap = { interpolator: 'interpolateReds', domainSpec: { type: 'minMax' } };
        map.mockImplementationOnce(() => {
            fromMap('neighborhoods', { colorMap });
            fromMap('neighborhoods', { colorAttribute: field });
        });
        fromPlot(field);
        expect(map).toHaveBeenCalledTimes(1);
        expect(mocks.urbanePlots.setColorMap).toHaveBeenCalledWith(colorMap);
        expect(plot).toHaveBeenCalledTimes(2);
        app.updateThematic('compute.score');
        expect(map).toHaveBeenCalledTimes(2);
        expect(plot).toHaveBeenLastCalledWith('compute.score');
        expect(app.onChange).toHaveBeenCalledTimes(4);
    });

    it('passes session IDs between views and resolves a reordered drill-down by building key', async () => {
        const city = buildings();
        city.features.forEach((f,i) => { f.id = 'city-' + i; });
        const app = await init(city);
        const subset = {...city, features: [...city.features].reverse().map((f,i) => ({...f, autkId: 900+i}))};
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(subset);
        await app.drillDown('none');
        mocks.urbaneMap.onSelection.mock.calls[0][0]('active_buildings', [900]);
        expect(mocks.urbanePlots.setSelection).toHaveBeenLastCalledWith([900]);
        mocks.urbanePlots.show.mock.calls.at(-1)![3]([901]);
        expect(mocks.urbaneMap.highlight).toHaveBeenLastCalledWith('active_buildings', [901]);
        app.openProposal();
        expect(app.scenario?.siteId).toBe('city-0');
    });

    it('uses the edited blocks when a footprint is finished and discards canceled drawings', async () => {
        const city = buildings();
        city.features[0].id = 'site';
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(city);
        await app.drillDown('none');
        app.selectedBuildingIds = [0];
        app.openProposal();
        app.demolishSite();
        const draw = mocks.urbaneMap.enableFootprintDrawing.mock.calls[0][0];
        const ring = [[-74, 40.7], [-74, 40.701], [-73.999, 40.701], [-73.999, 40.7]];
        const blocks = [{ height: 90, width: 100, depth: 100 }, { height: 20, width: 85, depth: 85 }];
        app.setFootprintDrawing(blocks);
        app.setFootprintDrawing(null);
        draw(ring);
        expect(app.scenario?.proposal).toBeNull();
        app.setFootprintDrawing(blocks);
        draw(ring);
        expect(app.drawingFootprint).toBe(false);
        expect(app.scenario?.blocks).toEqual(blocks);
        expect(app.scenario?.proposal?.properties?.height).toBe(110);
        expect(app.scenario?.customFootprint).toBeDefined();
        app.demolishSite();
        expect(app.scenario?.customFootprint).toBeUndefined();
        expect(mocks.impact).not.toHaveBeenCalled();
    });

    it('computes road impact without a view target and invalidates results after design edits', async () => {
        const city = buildings();
        city.features.forEach((feature, i) => { feature.properties = { ...feature.properties, building_id: String(i) }; });
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(city);
        await app.drillDown('none');
        app.selectedBuildingIds = [0];
        app.openProposal();
        await app.setImpactAnalysis('sky');
        const changes = [{ id: 0, existing: 50, proposed: 25, delta: -25 }];
        mocks.skyImpact.mockResolvedValueOnce(changes);
        app.setImpactView('existing');
        await app.runImpact();
        expect(mocks.skyImpact).toHaveBeenCalledWith(city, '0', app.scenario?.proposal, app.scenario?.roads, 'EPSG:32618');
        expect(mocks.impact).not.toHaveBeenCalled();
        expect(app.scenario).toMatchObject({ skyComputed: true, skyChanges: changes, view: 'proposed', running: false });
        expect(mocks.urbaneMap.showSkyImpact).toHaveBeenLastCalledWith(app.scenario?.roads, changes, 'proposed', true);
        app.highlightImpactResult(0);
        expect(mocks.urbaneMap.highlightSkyImpact).toHaveBeenLastCalledWith(Reflect.get(app.scenario.roads.features[0], 'autkId'));
        app.setImpactAnalysis('view');
        app.highlightImpactResult('0');
        expect(mocks.urbaneMap.highlightImpactSite).toHaveBeenCalledTimes(1);
        app.highlightImpactResult('1');
        expect(mocks.urbaneMap.highlightImpact).toHaveBeenLastCalledWith(1);
        expect(mocks.urbaneMap.showSkyImpact).toHaveBeenLastCalledWith(undefined, changes, 'proposed', true);
        await app.setImpactAnalysis('sky');
        expect(app.scenario?.view).toBe('proposed');
        app.updateProposal([{ height: 9, width: 100, depth: 100 }]);
        expect(app.scenario).toMatchObject({ skyComputed: false, skyChanges: [], view: 'proposed' });
        app.setImpactView('existing');
        app.setImpactView('proposed');
        expect(mocks.urbaneMap.showSkyImpact).toHaveBeenLastCalledWith(app.scenario?.roads, [], 'proposed', false);
    });

    it('defers the DB search and ignores a late response after leaving sky analysis', async () => {
        const city = buildings();
        city.features[0].id = 'site';
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(city);
        await app.drillDown('none');
        app.selectedBuildingIds = [0];
        app.openProposal();
        expect(mocks.urbaneData.nearbyRoads).not.toHaveBeenCalled();
        let resolve!: (value: FeatureCollection) => void;
        mocks.urbaneData.nearbyRoads.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
        const pending = app.setImpactAnalysis('sky');
        await app.setImpactAnalysis('view');
        resolve(roads());
        await pending;
        expect(app.scenario?.roads.features).toHaveLength(0);
        expect(app.scenario?.analysis).toBe('view');
    });

    it('discards stale road runs after edits, mode switches, or closing, and permits retry after failure', async () => {
        const city = buildings();
        city.features.forEach((feature, i) => { feature.properties = { ...feature.properties, building_id: String(i) }; });
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(city);
        await app.drillDown('none');
        app.selectedBuildingIds = [0];
        for (const change of ['edit', 'switch', 'close']) {
            if (!app.scenario) app.openProposal();
            await app.setImpactAnalysis('sky');
            let finish!: (rows: []) => void;
            mocks.skyImpact.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
            const pending = app.runImpact();
            if (change === 'edit') app.updateProposal([{ height: 9, width: 100, depth: 100 }]);
            if (change === 'switch') app.setImpactAnalysis('view');
            if (change === 'close') app.closeProposal();
            finish([]);
            await pending;
            expect(app.scenario?.skyComputed ?? false).toBe(false);
            expect(app.scenario?.running ?? false).toBe(false);
        }
        app.openProposal();
        await app.setImpactAnalysis('sky');
        mocks.skyImpact.mockRejectedValueOnce(new Error('GPU failed'));
        await expect(app.runImpact()).rejects.toThrow('GPU failed');
        expect(app.scenario).toMatchObject({ skyComputed: false, running: false });
        mocks.skyImpact.mockResolvedValueOnce([]);
        await app.runImpact();
        expect(app.scenario?.skyComputed).toBe(true);
    });

    it('joins neighborhood CSV indicators without losing source selection or changing scores on import', async () => {
        const app = await init();
        const table = parseIndicatorCsv('latitude,longitude,value\n40.7,-74,25');
        mocks.urbaneData.joinCsvIndicator.mockResolvedValueOnce({
            values: { neighborhoods: new Map([['Neighborhood', 25]]), active_buildings: new Map() }, report: {},
        });
        const before = mocks.score.mock.calls.length;
        await app.importCsv(table, 'avg', 'value', 'Income');
        expect(mocks.urbaneData.joinCsvIndicator).toHaveBeenCalledWith('upload1', expect.anything(), 'avg', 0, 300);
        expect(mocks.score.mock.calls).toHaveLength(before);
        expect(app.uploadedIndicators).toHaveLength(1);
        expect(app.uploadedIndicators[0].weight).toBe(0);
        expect(app.thematicColumn).toBe('csv.upload1');
        expect(app.selectedNeighIds).toEqual([0]);
        expect(mocks.urbanePlots.show.mock.calls.at(-1)?.[2].features[0].properties.csv.upload1).toBe(25);
        await app.updateWeights([...app.weights.map(() => 0), 0, 1], 'compute.score', [...app.scoreDirections.slice(0, -1), false]);
        expect(mocks.score.mock.calls.at(-1)?.[4]).toMatchObject([{ id: 'upload1', weight: 1 }]);
    });

    it('installs an upload at both levels and retains it across drill-up and a fresh subset', async () => {
        const city = buildings();
        city.features.forEach((feature, i) => { feature.id = `b${i}`; });
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValue(city);
        await app.drillDown('compute.score');
        mocks.urbaneData.joinCsvIndicator.mockResolvedValueOnce({
            values: { neighborhoods: new Map([['Neighborhood', 20]]), active_buildings: new Map([['b0', 10], ['b1', 30]]) }, report: {},
        });
        await app.importCsv(parseIndicatorCsv('latitude,longitude,value\n40.7,-74,10'), 'avg', 'value', 'Energy');
        await app.drillUp('csv.upload1');
        expect(app.thematicColumn).toBe('csv.upload1');
        expect(app.uploadedIndicators).toHaveLength(1);
        expect(mocks.urbanePlots.show.mock.calls.at(-1)?.[2].features[0].properties.csv.upload1).toBe(20);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce({ ...city, features: [city.features[1]] });
        await app.drillDown('compute.score');
        expect(app.uploadedIndicators).toHaveLength(1);
        const joined = mocks.urbaneMap.showBuildings.mock.calls.at(-1)?.[0];
        expect(joined.features[0].id).toBe('b1');
        expect(joined.features[0].properties.csv.upload1).toBe(30);
        expect(joined.features[0].properties.csvNormalized.upload1).toBe(0);
    });

    it('rejects invalid coordinates without installing any indicators', async () => {
        const app = await init();
        const before = mocks.urbanePlots.show.mock.calls.length;
        await expect(app.importCsv(parseIndicatorCsv('latitude,longitude,value\n999,-74,1'), 'avg', 'value', 'Metric')).rejects.toThrow(/invalid latitude/);
        expect(app.uploadedIndicators).toHaveLength(0);
        expect(mocks.urbanePlots.show.mock.calls).toHaveLength(before);
        expect(app.thematicColumn).toBe('compute.score');
    });

    it('does not install a partial indicator when one spatial join fails and permits retry', async () => {
        const app = await init();
        const table = parseIndicatorCsv('latitude,longitude\n40.7,-74');
        const before = mocks.urbanePlots.show.mock.calls.length;
        mocks.urbaneData.joinCsvIndicator.mockRejectedValueOnce(new Error('Spatial join failed'));
        await expect(app.importCsv(table, 'count', '', 'Observations')).rejects.toThrow('Spatial join failed');
        expect(app.uploadedIndicators).toHaveLength(0);
        expect(mocks.urbanePlots.show.mock.calls).toHaveLength(before);
        expect(app.thematicColumn).toBe('compute.score');
        mocks.urbaneData.joinCsvIndicator.mockResolvedValueOnce({
            values: { neighborhoods: new Map([['Neighborhood', 1]]), active_buildings: new Map() }, report: {},
        });
        await app.importCsv(table, 'count', '', 'Observations');
        expect(app.uploadedIndicators).toHaveLength(1);
    });

    it('updates score direction for built-in and imported indicators', async () => {
        const app = await init();
        expect(app.scoreDirections.slice(0, app.datasets.length + 1)).toEqual([true, false, true, false, false, false, false, false]);
        const directions = app.scoreDirections;
        directions[app.datasets.length] = true;
        directions[0] = false;
        await app.updateWeights([...app.weights, 0], 'compute.score', directions);
        expect(app.invertedFields.has('sjoin.count.arrest')).toBe(false);
        expect(app.invertedFields.has('sjoin.avg.skyExposure')).toBe(true);
        expect(mocks.score.mock.calls.at(-1)?.[6]).toEqual(new Set(['sjoin.count.noise', 'sjoin.avg.skyExposure']));

        mocks.urbaneData.joinCsvIndicator.mockResolvedValueOnce({
            values: { neighborhoods: new Map([['Neighborhood', 10]]), active_buildings: new Map() }, report: {},
        });
        await app.importCsv(parseIndicatorCsv('latitude,longitude,value\n40.7,-74,10'), 'avg', 'value', 'Pollution');
        const importedDirections = app.scoreDirections;
        importedDirections[importedDirections.length - 1] = true;
        await app.updateWeights([...app.weights.map(() => 0), 0, 1], 'compute.score', importedDirections);
        expect(app.uploadedIndicators[0].lowerIsBetter).toBe(true);
        expect(mocks.score.mock.calls.at(-1)?.[4]).toMatchObject([{ id: 'upload1', lowerIsBetter: true }]);
    });

    it('recomputes using only active indicators and restores the selected color on failure', async () => {
        const app = await init();
        await app.setDimensions(['sjoin.count.subway', 'sjoin.count.noise']);
        expect(app.dimensions).toEqual(['sjoin.count.subway', 'sjoin.count.noise']);
        expect(mocks.score.mock.calls.at(-1)?.[5]).toEqual(app.dimensions);
        expect(app.thematicColumn).toBe('sjoin.count.subway');
        expect(mocks.urbanePlots.setSelection).toHaveBeenLastCalledWith([0]);
        mocks.score.mockRejectedValueOnce(new Error('GPU failed'));
        await expect(app.setDimensions(['sjoin.count.subway', 'compute.score'])).rejects.toThrow('GPU failed');
        expect(app.dimensions).toEqual(['sjoin.count.subway', 'sjoin.count.noise']);
        expect(app.thematicColumn).toBe('sjoin.count.subway');
        await expect(app.setDimensions(['compute.score'])).rejects.toThrow(/two/);
    });

    it('shows the selected building collection in both the map and linked plots after drill-down', async () => {
        const app = await init();
        const selectedBuildings = buildings();
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(selectedBuildings);
        await app.drillDown('none');
        expect(mocks.urbaneData.loadActiveBuildings).toHaveBeenCalledWith(app.datasets, ['Neighborhood'], 300);
        expect(mocks.urbaneMap.showBuildings).toHaveBeenCalledWith(selectedBuildings);
        expect(mocks.urbanePlots.show).toHaveBeenLastCalledWith('active_buildings', app.datasets, selectedBuildings, expect.any(Function), app.dimensions,
            expect.any(String), expect.any(Function), []);
        expect(mocks.urbaneMap.updateThematic).toHaveBeenLastCalledWith('active_buildings', selectedBuildings, 'none');
        expect(app.currentLevel).toBe('active_buildings');
    });

    it('keeps neighborhoods selected when returning from building exploration', async () => {
        const app = await init();
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(buildings());
        await app.drillDown('none');
        await app.drillUp('none');
        expect(app.currentLevel).toBe('neighborhoods');
        expect(mocks.urbanePlots.setSelection).toHaveBeenLastCalledWith([0]);
        expect(mocks.urbaneMap.highlight).toHaveBeenLastCalledWith('neighborhoods', [0]);
    });

    it('uses buildings outside the drill-down and discards results after the target changes', async () => {
        const city = buildings();
        city.features.forEach((feature, i) => { feature.id = String(i); });
        city.features.push({ ...city.features[1], id: '2' });
        const app = await init(city);
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce({ ...city, features: [city.features[0]] });
        await app.drillDown('none');
        app.selectedBuildingIds = [0];
        app.openProposal();
        expect(mocks.urbaneMap.beginImpact).toHaveBeenCalledWith({ ...city, features: city.features.slice(1) });
        app.setImpactTarget('1');
        let finish!: (rows: []) => void;
        mocks.impact.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const pending = app.runImpact();
        await vi.waitFor(() => expect(mocks.impact).toHaveBeenCalledTimes(1));
        expect(mocks.urbaneData.nearbyBuildings).toHaveBeenCalledWith(city, '0', '1');
        expect(mocks.impact).toHaveBeenCalledWith(city, '0', '1', expect.anything(), 'EPSG:32618');
        app.setImpactTarget('2');
        finish([]);
        await pending;
        expect(app.scenario?.targetId).toBe('2');
        expect(app.scenario?.computed).toBe(false);
        const before = app.scenario?.proposal;
        expect(() => app.updateProposal([])).toThrow(/one to six blocks/);
        expect(app.scenario?.proposal).toBe(before);
        app.updateProposal([{ height: 12, width: 100, depth: 100 }]);
        expect(app.scenario?.targetId).toBe('2');
        expect(app.scenario?.proposal.properties?.parts[0].height).toBe(12);
        app.closeProposal();
        expect(mocks.urbaneMap.endImpact).toHaveBeenCalled();
        expect(mocks.urbanePlots.setSelection).toHaveBeenLastCalledWith([0]);
        expect(app.selectedBuildingIds).toEqual([0]);
    });

    it('failed drill-down preserves the level and permits retry', async () => {
        const app = await init();
        mocks.urbaneData.loadActiveBuildings.mockRejectedValueOnce(new Error('Data failed'));
        await expect(app.drillDown('none')).rejects.toThrow('Data failed');
        expect(app.currentLevel).toBe('neighborhoods');
        expect(mocks.urbaneMap.showBuildings).not.toHaveBeenCalled();
        mocks.urbaneData.loadActiveBuildings.mockResolvedValueOnce(buildings());
        await app.drillDown('none');
        expect(app.currentLevel).toBe('active_buildings');
    });

    it('prevents a score update from racing a level change', async () => {
        const app = await init();
        let resolve!: (data: FeatureCollection) => void;
        mocks.urbaneData.loadActiveBuildings.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
        const pending = app.drillDown('none');
        await expect(app.updateWeights([...app.weights, 0], 'none')).rejects.toThrow('wait');
        resolve(buildings());
        await pending;
        expect(app.currentLevel).toBe('active_buildings');
    });

    it('a rejected score update preserves weights and releases the operation lock', async () => {
        const app = await init();
        const original = [...app.weights];
        mocks.score.mockRejectedValueOnce(new Error('GPU failed'));
        await expect(app.updateWeights([0, 0, 0, 0, 0, 0, 1, 0], 'none')).rejects.toThrow('GPU failed');
        expect(app.weights).toEqual(original);
        await app.updateWeights([...original, 0], 'none');
        expect(mocks.urbanePlots.show).toHaveBeenCalledTimes(1);
        expect(mocks.urbanePlots.updateScores).toHaveBeenCalledTimes(1);
    });
});
