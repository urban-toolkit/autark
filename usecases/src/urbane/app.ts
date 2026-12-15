import type { Feature, FeatureCollection } from 'geojson';
import { createCoordinateTransform } from '@urban-toolkit/autk-core';
import { computeRoadSkyView, computeScore, DEFAULT_INVERTED_FIELDS, SCORE_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import { UrbaneData } from './data';
import { applyCsvIndicators, prepareCsvPoints } from './csv-indicators';
import type { CsvAggregation, CsvIndicator, CsvTable } from './csv-indicators';
import { IMPACT_CONTEXT, UrbaneMap } from './map';
import { buildingId, buildProposal, computeImpact, defaultBlocks } from './impact';
import type { ImpactView, ProposalBlock, VisibilityChange } from './impact';
import { ringToFootprintFeature } from '../shared/building-massing';
import { computeSkyImpact, nearbyRoads, ROAD_IMPACT_ID } from './sky-impact';
import { segmentRoadNetwork } from './roads';
import { UrbanePlots } from './plot';
import { DATASETS, DEFAULT_DISTANCE, DEFAULT_SKY_WEIGHT, DEFAULT_WEIGHTS, type UrbaneLevel } from './config';

type Scenario = {
    site: Feature;
    siteId: string;
    customFootprint?: Feature;
    demolished: boolean;
    blocks: ProposalBlock[];
    proposal: Feature | null;
    context: FeatureCollection;
    targetId?: string;
    view: ImpactView;
    changes: VisibilityChange[];
    running: boolean;
    computed: boolean;
    analysis: 'view' | 'sky';
    roads: FeatureCollection;
    skyChanges: VisibilityChange[];
    skyComputed: boolean;
};

export class UrbaneApp {
    private readonly data = new UrbaneData();
    private map!: UrbaneMap;
    private plots!: UrbanePlots;
    private neighborhoods!: FeatureCollection;
    private activeBuildings!: FeatureCollection;
    private allBuildings!: FeatureCollection;
    private baselineRoads!: FeatureCollection;
    private busy = false;
    private impactRevision = 0;
    private neighborhoodsNeedScore = false;

    private csvSequence = 0;
    private csvIndicators: CsvIndicator[] = [];
    public get activeDimensions(): string[] {
        return this.activeFields();
    }

    private activeFields(): string[] {
        const available = new Set(this.csvIndicators.map(indicator => `csv.${indicator.id}`));
        const fields = this.dimensions.filter(field => !field.startsWith('csv.') || available.has(field));
        return fields.length >= 2 ? fields : ['sjoin.avg.skyExposure', SCORE_FIELD];
    }

    public get uploadedIndicators(): readonly CsvIndicator[] {
        return this.csvIndicators;
    }

    public get scoreDirections(): boolean[] {
        return [...this.datasets.map(dataset => this.invertedFields.has(`sjoin.count.${dataset}`)),
            this.invertedFields.has(SKY_EXPOSURE_FIELD),
            ...this.uploadedIndicators.map(indicator => indicator.lowerIsBetter)];
    }

    public async importCsv(table: CsvTable, aggregation: CsvAggregation, valueColumn: string, label: string) {
        if (this.busy || this.scenario) throw new Error('Finish the current operation and close the proposal before importing data.');
        if (!label.trim()) throw new Error('Provide an indicator label.');
        const prepared = prepareCsvPoints(table, aggregation, valueColumn);
        this.busy = true;
        try {
            const id = `upload${++this.csvSequence}`;
            const { values, report } = await this.data.joinCsvIndicator(id, prepared.collection, aggregation, prepared.missingValues, this.distance);
            const indicator: CsvIndicator = { id, label: label.trim(), values, weight: 0, lowerIsBetter: false };
            const indicators = [...this.csvIndicators, indicator];
            const neighborhoods = applyCsvIndicators(this.neighborhoods, indicators, 'neighborhoods');
            const buildings = this.activeBuildings && applyCsvIndicators(this.activeBuildings, indicators, 'active_buildings');
            this.csvIndicators = indicators;
            this.neighborhoods = neighborhoods;
            if (buildings) this.activeBuildings = buildings;
            this.dimensions = [...this.dimensions, `csv.${id}`];
            this.reloadPlots();
            this.plots.setSelection(this.currentLevel === 'neighborhoods' ? this.selectedNeighIds : this.selectedBuildingIds);
            this.updateThematic(`csv.${id}`);
            return report;
        } finally { this.busy = false; }
    }

    public thematicColumn = SCORE_FIELD;
    public scenario?: Scenario;
    public drawingFootprint = false;
    public selectedBuildingIds: number[] = [];
    public dimensions = ['sjoin.count.subway', 'sjoin.count.noise', 'sjoin.avg.skyExposure', 'compute.score'];
    public onChange = () => {};

    public currentLevel: UrbaneLevel = 'neighborhoods';
    public selectedNeighIds: number[] = [];
    public readonly distance = DEFAULT_DISTANCE;
    public readonly datasets = [...DATASETS];
    public weights = [...DEFAULT_WEIGHTS];
    public skyExposureWeight = DEFAULT_SKY_WEIGHT;
    public invertedFields = new Set(DEFAULT_INVERTED_FIELDS);

    public async init(args: {
        canvas: HTMLCanvasElement;
        plotDivParallel: HTMLElement;
        plotDivTable: HTMLElement;
        onProgress: (message: string, note?: string) => void;
    }): Promise<void> {
        args.onProgress('Initializing spatial database…');
        await this.data.init();
        args.onProgress('Loading Manhattan data…', 'Buildings, neighborhoods, and urban indicators.');
        await this.data.loadBaseData(this.datasets);
        args.onProgress('Computing road sky exposure…', 'Sampling sky visibility along 125 m road segments.');
        this.allBuildings = await this.data.getVectorLayer('table_osm_buildings');
        const roadNetwork = segmentRoadNetwork(await this.data.getVectorLayer('table_osm_roads'));
        const roadsWithSky = await computeRoadSkyView(this.allBuildings, roadNetwork);
        this.baselineRoads = roadsWithSky;
        await this.data.updateLayer('table_osm_roads', roadsWithSky);
        args.onProgress('Joining sky exposure to neighborhoods…');
        await this.data.joinNeighborhoodSkyExposure();
        args.onProgress('Computing neighborhood scores…');
        this.neighborhoods = await computeScore(await this.data.getVectorLayer('neighborhoods'), this.datasets, this.weights, this.skyExposureWeight, [], this.activeDimensions, this.invertedFields);
        args.onProgress('Initializing map and charts…');
        this.map = new UrbaneMap(args.canvas);
        await this.map.init(this.data.getLayersMetadata(), (name) => this.data.getLayer(name), this.neighborhoods, roadsWithSky);
        this.map.enableFootprintDrawing((ring) => {
            if (!this.scenario) return;
            const workspaceCrs = this.data.db?.getWorkspaceConfiguration?.().crs ?? 'EPSG:3857';
            const toWorkspace = createCoordinateTransform('EPSG:4326', workspaceCrs);
            const projected = ring.map((pt) => toWorkspace(pt) as [number, number]);
            const footprint = ringToFootprintFeature(projected, this.scenario.siteId);
            this.drawingFootprint = false;
            this.updateProposal(this.scenario.blocks, footprint);
        });
        this.plots = new UrbanePlots(args.plotDivParallel, args.plotDivTable);
        this.reloadPlots();
        this.updateThematic(this.thematicColumn);
        this.map.onSelection((level, ids) => {
            if (this.busy) return;
            if (this.scenario) {
                if (this.scenario.analysis !== 'view' || level !== IMPACT_CONTEXT || !ids.length) return;
                const id = buildingId(this.scenario.context.features[ids[ids.length - 1]]);
                this.map.highlightImpact(-1);
                if (id) this.setImpactTarget(id);
                return;
            }
            if (level !== this.currentLevel) return;
            this.plots.setSelection(ids);
            this.updateSelection(ids);
        });
    }

    public setRoads(visible: boolean): void {
        this.map.setRoads(visible);
    }

    public setBasemap(visible: boolean): void {
        this.map.setBasemap(visible);
    }

    public updateThematic(column: string): void {
        if (column !== 'none' && (!this.activeDimensions.includes(column)
            || (column.startsWith('csv.') && !this.uploadedIndicators.some(indicator => `csv.${indicator.id}` === column)))) {
            column = this.activeDimensions.includes(SCORE_FIELD) ? SCORE_FIELD : this.activeDimensions.find(field => !field.startsWith('csv.')
                || this.uploadedIndicators.some(indicator => `csv.${indicator.id}` === field)) ?? 'none';
        }
        this.thematicColumn = column;
        this.map.updateThematic(this.currentLevel, this.getCurrentCollection(), column);
        this.plots.setColor(column);
        this.onChange();
    }

    public async updateWeights(newWeights: number[], thematicColumn: string, directions: boolean[] = this.scoreDirections): Promise<void> {
        if (this.busy) throw new Error('Please wait for the current operation to finish.');
        if (this.scenario) throw new Error('Close the proposal before changing weights.');
        this.busy = true;
        try {
            const uploaded = this.uploadedIndicators;
            if (newWeights.length !== this.datasets.length + 1 + uploaded.length || directions.length !== newWeights.length) {
                throw new Error('Provide a weight and direction for each dataset, sky exposure, and imported indicator.');
            }
            if (newWeights.some(weight => !Number.isFinite(weight) || weight < 0) || newWeights.reduce((sum, weight) => sum + weight, 0) > 1.000001) {
                throw new Error('Weights must be finite, non-negative, and total at most 1.');
            }
            const weights = newWeights.slice(0, this.datasets.length);
            const skyWeight = newWeights[this.datasets.length];
            const builtInFields = [...this.datasets.map(dataset => `sjoin.count.${dataset}`), SKY_EXPOSURE_FIELD];
            const invertedFields = new Set(builtInFields.filter((_, index) => directions[index]));
            const updated = uploaded.map((indicator, index) => ({ ...indicator,
                weight: newWeights[builtInFields.length + index], lowerIsBetter: directions[builtInFields.length + index] }));
            const scored = await computeScore(applyCsvIndicators(this.getCurrentCollection(), updated, this.currentLevel), this.datasets, weights, skyWeight, updated, this.activeDimensions, invertedFields);
            this.csvIndicators = this.csvIndicators.map(indicator => updated.find(item => item.id === indicator.id) ?? indicator);
            this.invertedFields = invertedFields;
            this.weights = weights;
            this.skyExposureWeight = skyWeight;
            if (this.currentLevel === 'neighborhoods') this.neighborhoods = scored;
            else {
                this.activeBuildings = scored;
                this.neighborhoodsNeedScore = true;
            }
            this.reloadPlots();
            const selection = this.currentLevel === 'neighborhoods' ? this.selectedNeighIds : this.selectedBuildingIds;
            this.plots.setSelection(selection);
            this.map.highlight(this.currentLevel, selection);
            this.updateThematic(thematicColumn);
        } finally { this.busy = false; }
    }

    public get neighborhoodNames(): string[] {
        return [...new Set(this.selectedNeighIds
            .map(id => this.neighborhoods.features[id]?.properties?.ntaname)
            .filter((name): name is string => typeof name === 'string' && name.length > 0))];
    }

    public async drillDown(thematicColumn: string): Promise<void> {
        if (this.busy) throw new Error('Please wait for the current operation to finish.');
        const names = this.neighborhoodNames;
        if (!names.length) throw new Error('Select at least one neighborhood before drilling into buildings.');
        this.busy = true;
        try {
            const buildings = await this.data.loadActiveBuildings(this.datasets, names, this.distance);
            const indicators = this.csvIndicators;
            const scored = await computeScore(applyCsvIndicators(buildings, indicators, 'active_buildings'), this.datasets, this.weights, this.skyExposureWeight, indicators, this.activeFields(), this.invertedFields);
            this.map.showBuildings(scored);
            this.activeBuildings = scored;
            this.currentLevel = 'active_buildings';
            this.selectedBuildingIds = [];
            this.reloadPlots();
            this.updateThematic(thematicColumn);
        } finally { this.busy = false; }
    }

    public async drillUp(thematicColumn: string): Promise<void> {
        if (this.busy) throw new Error('Please wait for the current operation to finish.');
        this.busy = true;
        try {
            if (this.neighborhoodsNeedScore) {
                this.neighborhoods = await computeScore(applyCsvIndicators(this.neighborhoods, this.csvIndicators, 'neighborhoods'), this.datasets, this.weights, this.skyExposureWeight,
                    this.csvIndicators, this.activeFields(), this.invertedFields);
                this.neighborhoodsNeedScore = false;
            }
            await this.data.removeLayer('active_buildings');
            this.closeProposal();
            this.map.showNeighborhoods();
            this.currentLevel = 'neighborhoods';
            this.selectedBuildingIds = [];
            this.reloadPlots();
            this.plots.setSelection(this.selectedNeighIds);
            this.map.highlight(this.currentLevel, this.selectedNeighIds);
            this.updateThematic(thematicColumn);
        } finally { this.busy = false; }
    }

    public openProposal(): void {
        if (this.busy || this.currentLevel !== 'active_buildings' || this.selectedBuildingIds.length !== 1) {
            throw new Error('Select a single building to use as the development site.');
        }
        const siteId = buildingId(this.activeBuildings.features[this.selectedBuildingIds[0]]);
        const site = siteId && this.allBuildings.features.find(feature => buildingId(feature) === siteId);
        if (!site || !siteId) throw new Error('The selected building is missing a stable site ID.');
        const blocks = defaultBlocks();
        const proposal = buildProposal(site, blocks);
        const context: FeatureCollection = {
            ...this.allBuildings,
            features: this.allBuildings.features.filter(feature => buildingId(feature) !== siteId),
        };
        this.map.beginImpact(context);
        this.drawingFootprint = false;
        this.scenario = { site, siteId, demolished: false, blocks, proposal, context, changes: [], view: 'proposed', running: false, computed: false,
            analysis: 'view', roads: nearbyRoads(this.baselineRoads, site), skyChanges: [], skyComputed: false };
        this.renderImpact();
    }

    public demolishSite(): void {
        if (!this.scenario) return;
        this.drawingFootprint = false;
        this.map.setFootprintTool?.('none');
        this.scenario = { ...this.scenario, demolished: true, proposal: null, changes: [], skyChanges: [], skyComputed: false,
            view: 'proposed', running: false, computed: false };
        this.impactRevision++;
        this.renderImpact();
    }

    public setFootprintDrawing(active: boolean): void {
        if (!this.scenario) return;
        this.drawingFootprint = active;
        this.map.setFootprintTool(active ? 'polygon' : 'none');
        this.onChange();
    }

    public updateProposal(blocks: ProposalBlock[], customFootprint?: Feature | null): void {
        if (!this.scenario) return;
        const nextFootprint = customFootprint === null ? undefined : (customFootprint ?? this.scenario.customFootprint);
        const proposal = buildProposal(this.scenario.site, blocks, nextFootprint);
        this.scenario = { ...this.scenario, demolished: false, blocks, customFootprint: nextFootprint, proposal, changes: [], skyChanges: [], skyComputed: false,
            view: 'proposed', running: false, computed: false };
        this.impactRevision++;
        this.renderImpact();
    }

    public setImpactTarget(id: string): void {
        if (!this.scenario || this.scenario.targetId === id || !this.scenario.context.features.some(feature => buildingId(feature) === id)) return;
        this.impactRevision++;
        this.scenario = { ...this.scenario, targetId: id, changes: [], view: 'proposed', running: false, computed: false };
        this.renderImpact();
    }

    public setImpactAnalysis(analysis: Scenario['analysis']): void {
        if (!this.scenario || this.scenario.analysis === analysis) return;
        this.impactRevision++;
        const computed = analysis === 'sky' ? this.scenario.skyComputed : this.scenario.computed;
        this.scenario = { ...this.scenario, analysis, running: false, view: computed ? 'difference' : 'proposed' };
        this.renderImpact();
    }

    public async runImpact(): Promise<void> {
        const scenario = this.scenario;
        if (!scenario || scenario.running || (scenario.analysis === 'view' && !scenario.targetId)) return;
        const revision = ++this.impactRevision;
        scenario.running = true;
        this.onChange();
        try {
            const changes = scenario.analysis === 'sky'
                ? await computeSkyImpact(this.allBuildings, scenario.siteId, scenario.proposal, scenario.roads)
                : await computeImpact(this.allBuildings, scenario.siteId, scenario.targetId!, scenario.proposal);
            if (revision !== this.impactRevision) return;
            if (scenario.analysis === 'sky') {
                scenario.skyChanges = changes;
                scenario.skyComputed = true;
            } else {
                scenario.changes = changes;
                scenario.computed = true;
            }
            scenario.view = 'difference';
            this.renderImpact();
        } catch (error) {
            if (revision === this.impactRevision) throw error;
        } finally {
            if (revision === this.impactRevision) {
                scenario.running = false;
                this.onChange();
            }
        }
    }

    public setImpactView(view: ImpactView): void {
        if (!this.scenario || (view === 'difference' && !(this.scenario.analysis === 'sky' ? this.scenario.skyComputed : this.scenario.computed))) return;
        this.scenario.view = view;
        this.renderImpact();
    }

    public highlightImpactResult(id: string): void {
        if (this.scenario?.analysis === 'sky') {
            const index = this.scenario.roads.features.findIndex(feature => feature.properties?.[ROAD_IMPACT_ID] === id);
            if (index >= 0) this.map.highlightSkyImpact(index);
            return;
        }
        if (id === this.scenario?.siteId) {
            this.map.highlightImpactSite();
            return;
        }
        const index = this.scenario?.context.features.findIndex(feature => buildingId(feature) === id);
        if (index !== undefined && index >= 0) this.map.highlightImpact(index);
    }

    public closeProposal(): void {
        if (!this.scenario) return;
        this.impactRevision++;
        this.drawingFootprint = false;
        this.map.setFootprintTool?.('none');
        this.scenario = undefined;
        this.map.endImpact();
        this.plots.setSelection(this.selectedBuildingIds);
        this.map.highlight('active_buildings', this.selectedBuildingIds);
        this.onChange();
    }

    private renderImpact(): void {
        if (!this.scenario) return;
        const { site, proposal, targetId, view, changes, analysis, roads, skyChanges, skyComputed } = this.scenario;
        this.map.showImpact(site, proposal, analysis === 'view' ? targetId : undefined, view, analysis === 'view' ? changes : []);
        this.map.showSkyImpact(analysis === 'sky' ? roads : undefined, skyChanges, view, skyComputed);
        this.onChange();
    }

    public async setDimensions(dimensions: string[]): Promise<void> {
        if (this.busy || this.scenario) throw new Error('Finish the current operation and close the proposal before changing active data.');
        const known = new Set([...this.datasets.map(dataset => `sjoin.count.${dataset}`), 'sjoin.avg.skyExposure', SCORE_FIELD,
            ...this.uploadedIndicators.map(indicator => `csv.${indicator.id}`)]);
        if (new Set(dimensions).size < 2 || dimensions.some(field => !known.has(field))) {
            throw new Error('Activate at least two available indicators.');
        }
        this.busy = true;
        try {
            const source = this.getCurrentCollection();
            const copy: FeatureCollection = { ...source, features: source.features.map(feature => ({ ...feature, properties: {
                ...feature.properties, sjoin: { ...feature.properties?.sjoin, avg: { ...feature.properties?.sjoin?.avg } },
            } })) };
            const scored = await computeScore(copy, this.datasets, this.weights, this.skyExposureWeight, this.uploadedIndicators, dimensions, this.invertedFields);
            this.dimensions = [...new Set(dimensions)];
            if (this.currentLevel === 'neighborhoods') this.neighborhoods = scored;
            else this.activeBuildings = scored;
            this.neighborhoodsNeedScore = true;
            this.reloadPlots();
            this.plots.setSelection(this.currentLevel === 'neighborhoods' ? this.selectedNeighIds : this.selectedBuildingIds);
            this.updateThematic(this.thematicColumn);
        } finally { this.busy = false; }
    }

    public clearSelection(): void {
        this.plots.setSelection([]);
        this.map.highlight(this.currentLevel, []);
        this.updateSelection([]);
    }

    private reloadPlots(): void {
        const available = new Set(this.uploadedIndicators.map(indicator => `csv.${indicator.id}`));
        if (this.thematicColumn !== 'none' && (!this.activeDimensions.includes(this.thematicColumn)
            || (this.thematicColumn.startsWith('csv.') && !available.has(this.thematicColumn)))) {
            this.thematicColumn = this.activeDimensions.includes(SCORE_FIELD) ? SCORE_FIELD
                : this.activeDimensions.find(field => !field.startsWith('csv.') || available.has(field)) ?? 'none';
        }
        const dimensions = this.activeDimensions;
        this.plots.show(this.currentLevel, this.datasets, this.getCurrentCollection(), (ids) => {
            if (this.scenario || this.busy) return;
            this.map.highlight(this.currentLevel, ids);
            this.updateSelection(ids);
        }, dimensions, this.thematicColumn, column => this.updateThematic(column), this.uploadedIndicators);
    }

    private updateSelection(ids: number[]): void {
        if (this.currentLevel === 'neighborhoods') this.selectedNeighIds = ids;
        else this.selectedBuildingIds = ids;
        this.onChange();
    }

    public onCameraEnd(handler: (cam: import('../shared/camera-param').CameraPose) => void): void {
        this.map.onCameraEnd(handler);
    }

    public setCamera(cam: import('../shared/camera-param').CameraPose | null): void {
        this.map.setCamera(cam);
    }

    private getCurrentCollection(): FeatureCollection {
        return this.currentLevel === 'neighborhoods' ? this.neighborhoods : this.activeBuildings;
    }
}
