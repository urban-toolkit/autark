import { ensureAutkIds } from '@urban-toolkit/autk-core';
import type { Feature, FeatureCollection } from 'geojson';
import {
  buildingId,
  buildProposal,
  computeImpact,
  defaultBlocks,
  type ImpactView,
  type ProposalBlock,
  type VisibilityChange,
} from './compute-impact';
import { Latest } from '@urban-toolkit/autk-ui';
import { computeSkyImpact, ROAD_IMPACT_ID } from './compute-sky';
import type { UrbaneMap } from './map';

export type Scenario = {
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
  loadingRoads: boolean;
  skyChanges: VisibilityChange[];
  skyComputed: boolean;
};

/** One visit to the proposal editor. The map and the results panel read the same scenario. */
export class ProposalSession {
  public scenario: Scenario;
  private pendingBlocks?: ProposalBlock[];

  public get drawingFootprint() {
    return !!this.pendingBlocks;
  }
  private readonly measurement = new Latest();
  private readonly search = new Latest();
  private loadedRoads = false;

  constructor(
    site: Feature,
    siteId: string,
    private readonly allBuildings: FeatureCollection,
    private readonly loadRoads: () => Promise<FeatureCollection>,
    private readonly loadBuildings: (targetId: string) => Promise<FeatureCollection>,
    private readonly map: UrbaneMap,
    private readonly onChange: () => void,
    private readonly crs?: string,
  ) {
    // Keep the site in its own map layer so a draft can replace it without changing the baseline.
    const blocks = defaultBlocks();
    const proposal = buildProposal(site, blocks);
    const context: FeatureCollection = {
      ...this.allBuildings,
      features: this.allBuildings.features.filter((feature) => buildingId(feature) !== siteId),
    };
    this.scenario = {
      site,
      siteId,
      demolished: false,
      blocks,
      proposal,
      context,
      changes: [],
      view: 'proposed',
      running: false,
      computed: false,
      analysis: 'view',
      loadingRoads: false,
      roads: { type: 'FeatureCollection', features: [] },
      skyChanges: [],
      skyComputed: false,
    };

    this.map.beginImpact(context);
  }

  /** A new design invalidates both measurements. Changing the target only invalidates visibility. */
  private replaceDesign(design: { proposal: Feature | null; blocks?: ProposalBlock[]; customFootprint?: Feature }) {
    this.scenario = {
      ...this.scenario,
      ...design,
      demolished: design.proposal === null,
      changes: [],
      skyChanges: [],
      skyComputed: false,
      view: 'proposed',
      running: false,
      computed: false,
    };
    this.measurement.cancel();
    this.renderImpact();
  }

  public demolishSite(): void {
    this.pendingBlocks = undefined;
    this.map.setFootprintTool?.('none');

    this.replaceDesign({ proposal: null, customFootprint: undefined });
  }

  public setFootprintDrawing(blocks: ProposalBlock[] | null): void {
    this.pendingBlocks = blocks ?? undefined;
    this.map.setFootprintTool(blocks ? 'polygon' : 'none');
    this.onChange();
  }

  public finishFootprint(footprint: Feature): void {
    const blocks = this.pendingBlocks;
    if (!blocks) return;
    this.pendingBlocks = undefined;
    this.updateProposal(blocks, footprint);
  }

  public updateProposal(blocks: ProposalBlock[], customFootprint?: Feature | null): void {
    // null resets to the site's footprint. An omitted argument preserves the current drawing.
    const nextFootprint = customFootprint === null ? undefined : (customFootprint ?? this.scenario.customFootprint);
    const proposal = buildProposal(this.scenario.site, blocks, nextFootprint);

    this.replaceDesign({ blocks, customFootprint: nextFootprint, proposal });
  }

  public setImpactTarget(id: string): void {
    if (this.scenario.targetId === id || !this.scenario.context.features.some((feature) => buildingId(feature) === id))
      return;
    this.measurement.cancel();
    this.scenario = { ...this.scenario, targetId: id, changes: [], view: 'proposed', running: false, computed: false };
    this.renderImpact();
  }

  public async setImpactAnalysis(analysis: Scenario['analysis']): Promise<void> {
    if (this.scenario.analysis === analysis) return;
    this.measurement.cancel();
    this.search.cancel();
    this.scenario = {
      ...this.scenario,
      analysis,
      loadingRoads: analysis === 'sky' && !this.loadedRoads,
      running: false,
      view: 'proposed',
    };
    this.renderImpact();
    if (analysis !== 'sky' || this.loadedRoads) return;

    // Membership depends on the original site, so design edits can reuse a pending search.
    const current = this.search.start();
    try {
      const roads = await this.loadRoads();
      if (!current()) return;
      this.scenario.loadingRoads = false;
      this.scenario.roads = roads;
      this.loadedRoads = true;
      this.renderImpact();
    } catch (error) {
      if (!current()) return;
      await this.setImpactAnalysis('view');
      throw error;
    }
  }

  public async runImpact(): Promise<void> {
    const scenario = this.scenario;
    if (scenario.running || (scenario.analysis === 'sky' ? !scenario.roads.features.length : !scenario.targetId))
      return;

    // A GPU call can finish after an edit, mode switch or close. Only the latest request may publish.
    const current = this.measurement.start();
    scenario.running = true;
    this.onChange();
    try {
      let changes: VisibilityChange[];
      if (scenario.analysis === 'sky') {
        changes = await computeSkyImpact(this.allBuildings, scenario.siteId, scenario.proposal, scenario.roads, this.crs);
      } else {
        const targetId = scenario.targetId!;
        const buildings = await this.loadBuildings(targetId);
        if (!current()) return;
        changes = await computeImpact(buildings, scenario.siteId, targetId, scenario.proposal, this.crs);
      }
      if (!current()) return;
      if (scenario.analysis === 'sky') {
        scenario.skyChanges = changes;
        scenario.skyComputed = true;
      } else {
        scenario.changes = changes;
        scenario.computed = true;
      }
      scenario.view = 'proposed';
      this.renderImpact();
    } catch (error) {
      if (current()) throw error;
    } finally {
      if (current()) {
        scenario.running = false;
        this.onChange();
      }
    }
  }

  public setImpactView(view: ImpactView): void {
    if (view === this.scenario.view) return;
    this.scenario.view = view;
    this.renderImpact();
  }

  public highlightImpactResult(id: string): void {
    if (this.scenario.analysis === 'sky') {
      const selected = ensureAutkIds(this.scenario.roads).features.find((feature) => feature.properties?.[ROAD_IMPACT_ID] === id);
      if (selected) this.map.highlightSkyImpact(selected.autkId);
      return;
    }
    if (id === this.scenario.siteId) {
      this.map.highlightImpactSite();
      return;
    }
    const selected = ensureAutkIds(this.scenario.context).features.find((feature) => buildingId(feature) === id);
    if (selected) this.map.highlightImpact(selected.autkId);
  }

  public close(): void {
    this.search.cancel();
    this.measurement.cancel();
    this.map.setFootprintTool?.('none');
    this.map.endImpact();
  }

  public renderImpact(): void {
    const { site, proposal, targetId, view, changes, analysis, roads, skyChanges, skyComputed } = this.scenario;
    this.map.showImpact(
      site,
      proposal,
      analysis === 'view' ? targetId : undefined,
      view,
      analysis === 'view' ? changes : [],
    );
    this.map.showSkyImpact(
      analysis === 'sky' && roads.features.length ? roads : undefined,
      skyChanges,
      view,
      skyComputed,
    );
    this.onChange();
  }
}
