import type { Feature, FeatureCollection } from 'geojson';
import { computeRoadSkyView, computeScore } from './compute';
import { UrbaneData } from './data';
import { IMPACT_CONTEXT, UrbaneMap } from './map';
import { buildingId, buildProposal, computeImpact, defaultBlocks, IMPACT_RANGE, nearbyBuildings } from './impact';
import type { ImpactView, ProposalBlock, ProposalUse, VisibilityChange } from './impact';
import { UrbanePlots } from './plot';
import { DATASETS, DEFAULT_DISTANCE, DEFAULT_WEIGHTS, type UrbaneLevel } from './config';

type Scenario = {
    site: Feature;
    siteId: string;
    use: ProposalUse;
    blocks: ProposalBlock[];
    proposal: Feature;
    context: FeatureCollection;
    targetId?: string;
    view: ImpactView;
    changes: VisibilityChange[];
    running: boolean;
    computed: boolean;
};

export class UrbaneApp {
    private readonly data = new UrbaneData();
    private map!: UrbaneMap;
    private plots!: UrbanePlots;
    private neighborhoods!: FeatureCollection;
    private activeBuildings!: FeatureCollection;
    private allBuildings!: FeatureCollection;
    private busy = false;
    private impactRevision = 0;
    private neighborhoodsNeedScore = false;

    public scenario?: Scenario;
    public selectedBuildingIds: number[] = [];
    public dimensions = ['sjoin.count.subway', 'sjoin.count.noise', 'sjoin.avg.skyExposure', 'compute.score'];
    public onChange = () => {};

    public currentLevel: UrbaneLevel = 'neighborhoods';
    public selectedNeighIds: number[] = [];
    public readonly distance = DEFAULT_DISTANCE;
    public readonly datasets = [...DATASETS];
    public weights = [...DEFAULT_WEIGHTS];
    public skyExposureWeight = 0;

    public async init(args: {
        canvas: HTMLCanvasElement;
        plotDivParallel: HTMLElement;
        plotDivTable: HTMLElement;
        onProgress: (message: string, note?: string) => void;
    }): Promise<void> {
        args.onProgress('Initializing spatial database...');
        await this.data.init();
        args.onProgress('Loading Manhattan datasets...', 'Importing local OSM, neighborhoods and point datasets.');
        await this.data.loadBaseData(this.datasets);
        args.onProgress('Computing road sky view...', 'Running render-based GPU analysis.');
        this.allBuildings = await this.data.getLayer('table_osm_buildings');
        const roadsWithSky = await computeRoadSkyView(this.allBuildings, await this.data.getLayer('table_osm_roads'));
        await this.data.updateLayer('table_osm_roads', roadsWithSky);
        args.onProgress('Joining sky exposure to neighborhoods...');
        await this.data.joinNeighborhoodSkyExposure();
        args.onProgress('Computing neighborhood scores...');
        this.neighborhoods = await computeScore(await this.data.getLayer('neighborhoods'), this.datasets, this.weights, this.skyExposureWeight);
        args.onProgress('Initializing map and plots...');
        this.map = new UrbaneMap(args.canvas);
        await this.map.init(this.data.getLayersMetadata(), (name) => this.data.getLayer(name), this.neighborhoods, roadsWithSky);
        this.plots = new UrbanePlots(args.plotDivParallel, args.plotDivTable);
        this.reloadPlots();
        this.map.onSelection((level, ids) => {
            if (this.busy) return;
            if (this.scenario) {
                if (level !== IMPACT_CONTEXT || !ids.length) return;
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

    public setBasemap(visible: boolean): void {
        this.map.setBasemap(visible);
    }

    public updateThematic(column: string): void {
        this.map.updateThematic(this.currentLevel, this.getCurrentCollection(), column);
    }

    public async updateWeights(newWeights: number[], thematicColumn: string): Promise<void> {
        if (this.busy) throw new Error('Please wait for the current operation to finish.');
        if (this.scenario) throw new Error('Close the proposal before changing weights.');
        this.busy = true;
        try {
            if (newWeights.length !== this.datasets.length + 1) throw new Error('Provide a weight for each dataset and sky exposure.');
            const weights = newWeights.slice(0, this.datasets.length);
            const skyWeight = newWeights[this.datasets.length];
            const scored = await computeScore(this.getCurrentCollection(), this.datasets, weights, skyWeight);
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
            const scored = await computeScore(buildings, this.datasets, this.weights, this.skyExposureWeight);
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
                this.neighborhoods = await computeScore(this.neighborhoods, this.datasets, this.weights, this.skyExposureWeight);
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

    public openProposal(use: ProposalUse): void {
        if (this.busy || this.currentLevel !== 'active_buildings' || this.selectedBuildingIds.length !== 1) {
            throw new Error('Select a single building to use as the development site.');
        }
        const siteId = buildingId(this.activeBuildings.features[this.selectedBuildingIds[0]]);
        const site = siteId && this.allBuildings.features.find(feature => buildingId(feature) === siteId);
        if (!site || !siteId) throw new Error('The selected building is missing a stable site ID.');
        const blocks = defaultBlocks(use);
        const proposal = buildProposal(site, use, blocks);
        const context = nearbyBuildings(this.allBuildings, site, 2 * IMPACT_RANGE);
        context.features = context.features.filter(feature => buildingId(feature) !== siteId);
        this.map.beginImpact(context, site);
        this.scenario = { site, siteId, use, blocks, proposal, context, changes: [], view: 'proposed', running: false, computed: false };
        this.renderImpact();
    }

    public updateProposal(use: ProposalUse, blocks: ProposalBlock[]): void {
        if (!this.scenario) return;
        const proposal = buildProposal(this.scenario.site, use, blocks);
        this.scenario = { ...this.scenario, use, blocks, proposal, changes: [], view: 'proposed', running: false, computed: false };
        this.impactRevision++;
        this.renderImpact();
    }

    public setImpactTarget(id: string): void {
        if (!this.scenario || this.scenario.targetId === id || !this.scenario.context.features.some(feature => buildingId(feature) === id)) return;
        this.impactRevision++;
        this.scenario = { ...this.scenario, targetId: id, changes: [], view: 'proposed', running: false, computed: false };
        this.renderImpact();
    }

    public async runImpact(): Promise<void> {
        const scenario = this.scenario;
        if (!scenario?.targetId || scenario.running) return;
        const revision = ++this.impactRevision;
        scenario.running = true;
        this.onChange();
        try {
            const changes = await computeImpact(this.allBuildings, scenario.siteId, scenario.targetId, scenario.proposal);
            if (revision !== this.impactRevision) return;
            scenario.changes = changes;
            scenario.computed = true;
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
        if (!this.scenario || (view === 'difference' && !this.scenario.computed)) return;
        this.scenario.view = view;
        this.renderImpact();
    }

    public highlightImpactResult(id: string): void {
        const index = this.scenario?.context.features.findIndex(feature => buildingId(feature) === id);
        if (index !== undefined && index >= 0) this.map.highlightImpact(index, true);
    }

    public closeProposal(): void {
        if (!this.scenario) return;
        this.impactRevision++;
        this.scenario = undefined;
        this.map.endImpact();
        this.plots.setSelection(this.selectedBuildingIds);
        this.map.highlight('active_buildings', this.selectedBuildingIds);
        this.onChange();
    }

    private renderImpact(): void {
        if (!this.scenario) return;
        const { site, proposal, targetId, view, changes } = this.scenario;
        this.map.showImpact(site, proposal, targetId, view, changes);
        this.onChange();
    }

    public setDimensions(dimensions: string[]): void {
        this.dimensions = dimensions;
        this.reloadPlots();
        this.plots.setSelection(this.currentLevel === 'neighborhoods' ? this.selectedNeighIds : this.selectedBuildingIds);
    }

    public clearSelection(): void {
        this.plots.setSelection([]);
        this.map.highlight(this.currentLevel, []);
        this.updateSelection([]);
    }

    private reloadPlots(): void {
        this.plots.show(this.currentLevel, this.datasets, this.getCurrentCollection(), (ids) => {
            if (this.scenario || this.busy) return;
            this.map.highlight(this.currentLevel, ids);
            this.updateSelection(ids);
        }, this.dimensions);
    }

    private updateSelection(ids: number[]): void {
        if (this.currentLevel === 'neighborhoods') this.selectedNeighIds = ids;
        else this.selectedBuildingIds = ids;
        this.onChange();
    }

    private getCurrentCollection(): FeatureCollection {
        return this.currentLevel === 'neighborhoods' ? this.neighborhoods : this.activeBuildings;
    }
}
