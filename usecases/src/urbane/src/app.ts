import type { Feature, FeatureCollection } from 'geojson';
import { createCoordinateTransform, getFeatures, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { linked } from '@urban-toolkit/autk-ui';
import { computeRoadSkyView } from './compute-sky';
import { computeScore, DEFAULT_INVERTED_FIELDS } from './compute-score';
import {
  indicatorFields,
  SCORE_FIELD,
  SKY_EXPOSURE_FIELD,
  prepareWeights,
  scoreDirections,
  type ScoreSettings,
  DATASETS,
  SCORE_RADIUS_MAP_UNITS,
  DEFAULT_SKY_WEIGHT,
  DEFAULT_WEIGHTS,
  type UrbaneLevel,
} from './config';
import { UrbaneData } from './db';
import {
  applyCsvIndicators,
  prepareCsvPoints,
  segmentRoadNetwork,
  type CsvAggregation,
  type CsvIndicator,
  type CsvTable,
} from './data';
import { IMPACT_CONTEXT, UrbaneMap } from './map';
import { buildingId, type ImpactView, type ProposalBlock } from './compute-impact';
import { ProposalSession } from './app-scenario';
import { ringToFootprintFeature } from '../../shared/building-massing';
import { UrbanePlots } from './plot';

/** Coordinate the current population, its scores and the views that display it. */
export class UrbaneApp {
  private readonly data = new UrbaneData();
  private map!: UrbaneMap;

  public destroy() {
    this.map?.destroy();
  }
  private plots!: UrbanePlots;
  private neighborhoods!: FeatureCollection;
  private activeBuildings!: FeatureCollection;
  private activeById!: ReturnType<typeof indexFeatures<FeatureCollection>>;

  private setActiveBuildings(collection: FeatureCollection): void {
    this.activeById = indexFeatures(collection);
    this.activeBuildings = collection;
  }
  private allBuildings!: FeatureCollection;
  private baselineRoads!: FeatureCollection;
  private busy = false;
  private neighborhoodsNeedScore = false;

  private csvSequence = 0;
  private csvIndicators: CsvIndicator[] = [];

  private session?: ProposalSession;
  private readonly colors = linked<string>({ initial: SCORE_FIELD });

  public get thematicColumn(): string {
    return this.colors.value;
  }

  public selectedBuildingIds: AutkId[] = [];
  public dimensions = ['sjoin.count.subway', 'sjoin.count.noise', 'sjoin.avg.skyExposure', 'compute.score'];
  public onChange = () => {};
  public onFootprintError = (error: unknown) => console.error(error);

  public currentLevel: UrbaneLevel = 'neighborhoods';
  public selectedNeighIds: AutkId[] = [];
  public readonly distance = SCORE_RADIUS_MAP_UNITS;
  public readonly datasets = [...DATASETS];
  public weights = [...DEFAULT_WEIGHTS];
  public skyExposureWeight = DEFAULT_SKY_WEIGHT;
  public invertedFields = new Set(DEFAULT_INVERTED_FIELDS);

  public get scenario() {
    return this.session?.scenario;
  }

  public get drawingFootprint() {
    return this.session?.drawingFootprint ?? false;
  }

  public async init(args: {
    canvas: HTMLCanvasElement;
    legendContainer?: HTMLElement;
    plotDivParallel: HTMLElement;
    plotDivTable: HTMLElement;
    onProgress: (message: string, note?: string) => void;
  }): Promise<void> {
    args.onProgress('Initializing spatial database…');
    await this.data.init();
    args.onProgress('Loading Manhattan data…', 'Buildings, neighborhoods, and urban indicators.');
    await this.data.loadBaseData(this.datasets);

    // Segmentation changes the population. Replace the roads before DB computes neighborhood averages.
    args.onProgress('Computing road sky exposure…', 'Sampling sky visibility along 125 m road segments.');
    this.allBuildings = await this.data.getVectorLayer('table_osm_buildings');
    const { crs } = this.data.db.getWorkspaceConfiguration();
    const roadNetwork = segmentRoadNetwork(await this.data.getVectorLayer('table_osm_roads'), crs);
    const roadsWithSky = await computeRoadSkyView(this.allBuildings, roadNetwork, undefined, crs);
    this.baselineRoads = roadsWithSky;
    await this.data.updateLayer('table_osm_roads', roadsWithSky);
    args.onProgress('Joining sky exposure to neighborhoods…');
    await this.data.joinNeighborhoodSkyExposure();
    args.onProgress('Computing neighborhood scores…');
    this.neighborhoods = await this.scorePopulation(await this.data.getVectorLayer('neighborhoods'));

    // Both views receive the same scored collection and therefore share feature identities.
    args.onProgress('Initializing map and charts…');
    this.map = new UrbaneMap(args.canvas, args.legendContainer, crs);
    await this.map.init(
      this.data.getLayersMetadata(),
      (name) => this.data.getLayer(name),
      this.neighborhoods,
      roadsWithSky,
    );
    this.plots = new UrbanePlots(args.plotDivParallel, args.plotDivTable);
    this.connectMap();
    this.connectColors();
    this.reloadPlots();
    this.updateThematic(this.thematicColumn);
  }

  private connectMap(): void {
    this.map.enableFootprintDrawing((ring) => {
      const session = this.session;
      if (!session) return;
      const workspaceCrs = this.data.db.getWorkspaceConfiguration().crs;
      const toWorkspace = createCoordinateTransform('EPSG:4326', workspaceCrs);
      const projected = ring.map((pt) => toWorkspace(pt) as [number, number]);
      const footprint = ringToFootprintFeature(projected, session.scenario.siteId);
      try {
        session.finishFootprint(footprint);
      } catch (error) {
        this.onFootprintError(error);
        this.onChange();
      }
    });

    // In proposal mode a click chooses a viewing target. During exploration it selects rows.
    this.map.onSelection((level, ids) => {
      if (this.busy) return;
      if (this.scenario) {
        if (this.scenario.analysis !== 'view' || level !== IMPACT_CONTEXT || !ids.length) return;
        const id = buildingId(this.map.impactBuilding(ids[ids.length - 1]));
        this.map.highlightImpact(null);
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

  public setNeighborhoods(visible?: boolean): void {
    this.map.setNeighborhoods(visible, this.currentLevel);
  }

  public setBasemap(visible: boolean): void {
    this.map.setBasemap(visible);
  }

  private connectColors(): void {
    // The same column may need a new domain after scoring or changing levels.
    // Skip the originating view and ignore synchronous echoes from Map.
    const channel = this.colors;
    channel.connect(
      'map',
      (column) => {
        this.map.updateThematic(this.currentLevel, this.getCurrentCollection(), column);
      },
      { replay: false },
    );
    channel.connect('plot', (column) => this.plots.setColor(column), { replay: false });
    channel.connect('controls', () => this.onChange(), { replay: false });

    this.map.onStyleChange((layer, changes) => {
      if (layer !== this.currentLevel) return;
      // Map chooses the ramp and domain policy for each indicator, including uploaded data.
      if (changes.colorMap) this.plots.setColorMap(changes.colorMap);
      if (changes.colorAttribute === undefined) return;
      const column = changes.colorAttribute ?? 'none';
      if (column === this.resolveThematic(column)) channel.publish(column, 'map');
    });
  }

  public updateThematic(column: string): void {
    this.colors.publish(this.resolveThematic(column));
  }

  // Scoring uses only the indicators available in the current collection.
  public get activeDimensions(): string[] {
    const available = new Set(this.csvIndicators.map((indicator) => `csv.${indicator.id}`));
    const fields = this.dimensions.filter((field) => !field.startsWith('csv.') || available.has(field));
    return fields.length >= 2 ? fields : [SKY_EXPOSURE_FIELD, SCORE_FIELD];
  }

  public get uploadedIndicators(): readonly CsvIndicator[] {
    return this.csvIndicators;
  }

  public get scoreDirections(): boolean[] {
    return scoreDirections(this.datasets, this);
  }

  /** Every level uses the same scoring pipeline. Only the feature population and settings vary. */
  private scorePopulation(
    collection: FeatureCollection,
    options: { settings?: ScoreSettings; fields?: string[] } = {},
  ) {
    const settings = options.settings ?? this;
    return computeScore(
      collection,
      this.datasets,
      settings.weights,
      settings.skyExposureWeight,
      settings.uploadedIndicators,
      options.fields ?? this.activeDimensions,
      settings.invertedFields,
    );
  }

  private displayScores(scored: FeatureCollection, column: string, change: 'axes' | 'weights') {
    if (this.currentLevel === 'neighborhoods') this.neighborhoods = scored;
    else this.setActiveBuildings(scored);
    this.neighborhoodsNeedScore = this.currentLevel === 'active_buildings';

    if (change === 'axes') this.reloadPlots();
    else this.plots.updateScores(this.currentLevel, scored, this.uploadedIndicators);

    // A new score may move a row outside an old brush. Keep the selected IDs across views.
    this.plots.setSelection(this.selection);
    this.map.highlight(this.currentLevel, this.selection);
    this.updateThematic(column);
  }

  public async setDimensions(dimensions: string[]): Promise<void> {
    if (this.busy || this.scenario) {
      throw new Error('Finish the current operation and close the proposal before changing active data.');
    }
    const fields = indicatorFields(this.datasets, this.uploadedIndicators);
    const known = new Set([SCORE_FIELD, ...fields.map((input) => input.field)]);
    if (new Set(dimensions).size < 2 || dimensions.some((field) => !known.has(field))) {
      throw new Error('Activate at least two available indicators.');
    }
    this.busy = true;
    try {
      const scored = await this.scorePopulation(this.getCurrentCollection(), { fields: dimensions });
      this.dimensions = [...new Set(dimensions)];
      this.displayScores(scored, this.thematicColumn, 'axes');
    } finally {
      this.busy = false;
    }
  }

  public async importCsv(table: CsvTable, aggregation: CsvAggregation, valueColumn: string, label: string) {
    if (this.busy || this.scenario)
      throw new Error('Finish the current operation and close the proposal before importing data.');
    if (!label.trim()) throw new Error('Provide an indicator label.');
    const prepared = prepareCsvPoints(table, aggregation, valueColumn);
    this.busy = true;
    try {
      const id = `upload${++this.csvSequence}`;
      const { values, report } = await this.data.joinCsvIndicator(
        id,
        prepared.rows,
        aggregation,
        prepared.missingValues,
        this.distance,
      );
      const indicator: CsvIndicator = { id, label: label.trim(), values, weight: 0, lowerIsBetter: false };
      const indicators = [...this.csvIndicators, indicator];
      const neighborhoods = applyCsvIndicators(this.neighborhoods, indicators, 'neighborhoods');
      const buildings =
        this.activeBuildings && applyCsvIndicators(this.activeBuildings, indicators, 'active_buildings');
      this.csvIndicators = indicators;
      this.neighborhoods = neighborhoods;
      if (buildings) this.setActiveBuildings(buildings);
      this.dimensions = [...this.dimensions, `csv.${id}`];
      this.reloadPlots();
      this.plots.setSelection(this.selection);
      this.updateThematic(`csv.${id}`);
      return report;
    } finally {
      this.busy = false;
    }
  }

  public async updateWeights(
    newWeights: number[],
    thematicColumn: string,
    directions: boolean[] = this.scoreDirections,
  ): Promise<void> {
    if (this.busy) throw new Error('Please wait for the current operation to finish.');
    if (this.scenario) throw new Error('Close the proposal before changing weights.');
    this.busy = true;
    try {
      const next = prepareWeights(this.datasets, this.uploadedIndicators, newWeights, directions);
      const collection = applyCsvIndicators(this.getCurrentCollection(), next.uploadedIndicators, this.currentLevel);
      const scored = await this.scorePopulation(collection, { settings: next });

      // Commit weights only after the GPU succeeds so a failed run can be retried.
      this.csvIndicators = next.uploadedIndicators;
      this.invertedFields = next.invertedFields;
      this.weights = next.weights;
      this.skyExposureWeight = next.skyExposureWeight;
      this.displayScores(scored, thematicColumn, 'weights');
    } finally {
      this.busy = false;
    }
  }

  public get neighborhoodNames(): string[] {
    return [
      ...new Set(
        getFeatures(this.neighborhoods, this.selectedNeighIds)
          .map(feature => feature.properties?.ntaname)
          .filter((name): name is string => typeof name === 'string' && name.length > 0),
      ),
    ];
  }

  public async drillDown(thematicColumn: string): Promise<void> {
    if (this.busy) throw new Error('Please wait for the current operation to finish.');
    const names = this.neighborhoodNames;
    if (!names.length) throw new Error('Select at least one neighborhood before drilling into buildings.');
    this.busy = true;
    try {
      const buildings = await this.data.loadActiveBuildings(this.datasets, names, this.distance);
      const scored = await this.scorePopulation(applyCsvIndicators(buildings, this.csvIndicators, 'active_buildings'));
      this.map.showBuildings(scored);
      this.setActiveBuildings(scored);
      this.currentLevel = 'active_buildings';
      this.selectedBuildingIds = [];
      this.reloadPlots();
      this.updateThematic(thematicColumn);
    } finally {
      this.busy = false;
    }
  }

  public async drillUp(thematicColumn: string): Promise<void> {
    if (this.busy) throw new Error('Please wait for the current operation to finish.');
    this.busy = true;
    try {
      // Changes made at building level also affect the scores shown when returning to neighborhoods.
      if (this.neighborhoodsNeedScore) {
        const collection = applyCsvIndicators(this.neighborhoods, this.csvIndicators, 'neighborhoods');
        this.neighborhoods = await this.scorePopulation(collection);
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
    } finally {
      this.busy = false;
    }
  }

  // Exploration stays loaded while the proposal editor compares the site with its surroundings.
  public openProposal(): void {
    if (this.busy || this.currentLevel !== 'active_buildings' || this.selectedBuildingIds.length !== 1) {
      throw new Error('Select a single building to use as the development site.');
    }
    // The baseline and drill-down are different populations. Cross that boundary by building ID.
    const selected = this.activeById.get(this.selectedBuildingIds[0]);
    const siteId = selected && buildingId(selected);
    const site = siteId && this.allBuildings.features.find((feature) => buildingId(feature) === siteId);
    if (!site || !siteId) throw new Error('The selected building is missing a stable site ID.');

    this.session = new ProposalSession(
      site,
      siteId,
      this.allBuildings,
      () => this.data.nearbyRoads(this.baselineRoads, site),
      (targetId) => this.data.nearbyBuildings(this.allBuildings, siteId, targetId),
      this.map,
      () => this.onChange(),
      this.data.db.getWorkspaceConfiguration().crs,
    );
    this.session.renderImpact();
  }

  public demolishSite(): void {
    this.session?.demolishSite();
  }

  public setFootprintDrawing(blocks: ProposalBlock[] | null): void {
    this.session?.setFootprintDrawing(blocks);
  }

  public updateProposal(blocks: ProposalBlock[], customFootprint?: Feature | null): void {
    this.session?.updateProposal(blocks, customFootprint);
  }

  public setImpactTarget(id: string): void {
    this.session?.setImpactTarget(id);
  }

  public async setImpactAnalysis(analysis: 'view' | 'sky'): Promise<void> {
    await this.session?.setImpactAnalysis(analysis);
  }

  public async runImpact(): Promise<void> {
    await this.session?.runImpact();
  }

  public setImpactView(view: ImpactView): void {
    this.session?.setImpactView(view);
  }

  public highlightImpactResult(id: string | AutkId): void {
    this.session?.highlightImpactResult(id);
  }

  public closeProposal(): void {
    if (!this.session) return;
    this.session.close();
    this.session = undefined;
    this.plots.setSelection(this.selectedBuildingIds);
    this.map.highlight('active_buildings', this.selectedBuildingIds);
    this.onChange();
  }

  private get selection(): AutkId[] {
    return this.currentLevel === 'neighborhoods' ? this.selectedNeighIds : this.selectedBuildingIds;
  }

  public clearSelection(): void {
    this.plots.setSelection([]);
    this.map.highlight(this.currentLevel, []);
    this.updateSelection([]);
  }

  /** An uploaded field may be absent after a reload. Fall back to a visible axis. */
  private resolveThematic(column: string): string {
    const fields = this.activeDimensions;
    if (column === 'none' || fields.includes(column)) return column;
    return fields.includes(SCORE_FIELD) ? SCORE_FIELD : (fields[0] ?? 'none');
  }

  private reloadPlots(): void {
    const dimensions = this.activeDimensions;
    this.plots.show(
      this.currentLevel,
      this.datasets,
      this.getCurrentCollection(),
      (ids) => {
        if (this.scenario || this.busy) return;
        this.map.highlight(this.currentLevel, ids);
        this.updateSelection(ids);
      },
      dimensions,
      this.resolveThematic(this.thematicColumn),
      (column) => this.colors.publish(column, 'plot'),
      this.uploadedIndicators,
    );
  }

  private updateSelection(ids: AutkId[]): void {
    if (this.currentLevel === 'neighborhoods') this.selectedNeighIds = ids;
    else this.selectedBuildingIds = ids;
    this.onChange();
  }

  public onCameraEnd(handler: (cam: import('../../shared/camera-param').CameraPose) => void): void {
    this.map.onCameraEnd(handler);
  }

  public setCamera(cam: import('../../shared/camera-param').CameraPose | null): void {
    this.map.setCamera(cam);
  }

  private getCurrentCollection(): FeatureCollection {
    return this.currentLevel === 'neighborhoods' ? this.neighborhoods : this.activeBuildings;
  }
}
