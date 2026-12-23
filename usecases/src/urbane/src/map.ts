import { legendPanel } from '@urban-toolkit/autk/map-ui';
import type { Feature, FeatureCollection, Geometry } from 'geojson';
import type { AutkDb } from '@urban-toolkit/autk-db';
import {
  AutkMap,
  MapEvent,
  RegionDrawer,
  RegionDrawerEvent,
  TILE_SOURCES,
  type DrawTool,
} from '@urban-toolkit/autk-map';
import {
  type AutkId,
  type StyleChange,
  ColorMapDomainStrategy,
  ColorMapInterpolator,
  computeBoundingBox,
  valueAtPath,
} from '@urban-toolkit/autk-core';
import { ROAD_SKY_VIEW_FIELD, SKY_EXPOSURE_FIELD, TOUCH_FIRST, type UrbaneLevel } from './config';
import { buildingId, impactClass, type ImpactView, type VisibilityChange } from './compute-impact';
import { ROAD_IMPACT_ID } from './compute-sky';
import { applyCameraPose, readCameraPose, type CameraPose } from '../../shared/camera-param';

export const IMPACT_CONTEXT = 'impact_context';
const IMPACT_SITE = 'impact_site';
export const IMPACT_ROADS = 'impact_roads';
const CHANGE_COLORS = { Loss: '#bf4225', Gain: '#2169ab' } as const;
const BUILDING_COLORS = { ...CHANGE_COLORS, 'Other buildings': '#b6c0c4', 'View target': '#097b69' } as const;
const ROAD_COLORS = { ...CHANGE_COLORS, 'No measured change': '#b6c0c4', 'Not analyzed': '#687984' } as const;

function displayedChanges(view: ImpactView, changes: VisibilityChange[]) {
  const byId = new Map<string, number>();
  if (view === 'proposed') {
    for (const change of changes) byId.set(change.id, change.delta);
  }
  return byId;
}

export class UrbaneMap {
  private readonly map: AutkMap;
  private readonly canvas: HTMLCanvasElement;
  private drawer?: RegionDrawer;
  private impactContext?: FeatureCollection;
  private renderedSite?: Feature;
  private basemapLoaded = false;
  private roadsVisible = false;
  private neighborhoodVisibility?: boolean;
  private impactRoads?: FeatureCollection;

  public constructor(canvas: HTMLCanvasElement, legendContainer?: HTMLElement, crs?: string) {
    this.canvas = canvas;
    this.map = new AutkMap(canvas, {
      crs,
      showUi: false,
      pickOn: TOUCH_FIRST ? 'click' : 'double-click',
      touchOrbit: 'twist',
    });
    if (legendContainer) {
      const legend = legendPanel(this.map.controls.legend);
      legendContainer.append(legend.element);
      this.map.onDestroy(legend.dispose);
    }
  }

  public destroy() {
    this.map.destroy();
  }

  public enableFootprintDrawing(onRing: (ring: [number, number][]) => void): void {
    if (this.drawer || !this.canvas.parentElement) return;
    this.drawer = new RegionDrawer(this.map, this.canvas.parentElement, { color: () => '#1d4ed8' });
    this.drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
      this.drawer?.setTool('none');
      onRing(ring as [number, number][]);
    });
  }

  public setFootprintTool(tool: DrawTool): void {
    this.drawer?.setTool(tool);
  }

  public async init(
    layers: ReturnType<AutkDb['getLayersMetadata']>,
    getLayer: (name: string) => Promise<FeatureCollection<Geometry | null>>,
    neighborhoods: FeatureCollection,
    roadsWithSky: FeatureCollection,
  ): Promise<void> {
    await this.map.init();
    for (const layer of layers) {
      if (layer.type === 'points' || layer.type === 'buildings') continue;
      const collection =
        layer.name === 'neighborhoods'
          ? neighborhoods
          : layer.name === 'table_osm_roads'
            ? roadsWithSky
            : await getLayer(layer.name);
      this.map.loadCollection(layer.name, { collection, type: layer.type });
    }
    this.map.updateRenderInfo('neighborhoods', { opacity: 0.75, isClick: true, isSkip: false });
    this.map.updateColorMap('table_osm_roads', {
      colorMap: {
        domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [5, 95] },
      },
    });
    this.map.updateThematic('table_osm_roads', {
      collection: roadsWithSky,
      property: `properties.${ROAD_SKY_VIEW_FIELD}`,
    });
    this.map.updateRenderInfo('table_osm_roads', { isColorMap: true, isSkip: true });
    this.map.draw();
  }

  public setRoads(visible: boolean): void {
    this.roadsVisible = visible;
    this.map.updateRenderInfo('table_osm_roads', { isSkip: !!this.impactRoads || !visible });
    this.map.draw();
  }

  public setNeighborhoods(visible: boolean | undefined, level: UrbaneLevel): void {
    this.neighborhoodVisibility = visible;
    this.syncNeighborhoods(level);
    this.map.draw();
  }

  private syncNeighborhoods(level: UrbaneLevel): void {
    // In Local and Impact, polygons provide context without intercepting building picks.
    const city = level === 'neighborhoods';
    const visible = this.neighborhoodVisibility ?? city;
    this.map.updateRenderInfo('neighborhoods', { isSkip: !visible, isClick: city && visible });
  }

  public setBasemap(visible: boolean): void {
    if (visible && !this.basemapLoaded) {
      this.map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
      this.basemapLoaded = this.map.getTileStats('imagery') !== null;
      if (!this.basemapLoaded)
        throw new Error('Light OSM could not be initialized. The vector map is still available.');
    }
    if (!this.basemapLoaded) return;
    this.map.updateRenderInfo('imagery', { isSkip: !visible });
    this.map.updateRenderInfo('table_osm_surface', { isSkip: visible });
    this.map.updateRenderInfo('table_osm_water', { opacity: visible ? 0.45 : 1 });
    this.map.updateRenderInfo('table_osm_parks', { opacity: visible ? 0.45 : 1 });
  }

  public updateThematic(level: UrbaneLevel, collection: FeatureCollection, column: string): void {
    const imported = column.startsWith('csv.');
    const hasValues =
      !imported ||
      collection.features.some((feature) => {
        const value = valueAtPath(feature.properties ?? {}, column);
        return typeof value === 'number' && Number.isFinite(value);
      });
    if (column === 'none' || !hasValues) {
      this.map.updateRenderInfo(level, { isColorMap: false });
    } else {
      this.map.updateColorMap(level, {
        colorMap: imported
          ? {
              type: 'sequential',
              colors: ['#eff3ff', '#6baed6', '#08519c'],
              domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
            }
          : {
              interpolator: ColorMapInterpolator.SEQ_REDS,
              domainSpec:
                column === SKY_EXPOSURE_FIELD || column === ROAD_SKY_VIEW_FIELD
                  ? { type: ColorMapDomainStrategy.PERCENTILE, params: [5, 95] }
                  : { type: ColorMapDomainStrategy.MIN_MAX },
            },
      });
      this.map.updateThematic(level, { collection, property: `properties.${column}` });
      this.map.updateRenderInfo(level, { isColorMap: true });
    }
    this.map.draw();
  }

  public onStyleChange(receive: (layer: string, changes: StyleChange) => void): void {
    this.map.events.on(MapEvent.STYLE_CHANGE, ({ layerId, changes }) => receive(layerId, changes));
  }

  // Exploration views share session IDs, even when the table and map use different orders.
  public onSelection(onSelection: (level: string, ids: AutkId[]) => void): void {
    this.map.events.on(MapEvent.CLICK, ({ layerId, selection }) => onSelection(layerId, selection));
  }

  public impactBuilding(id: AutkId) {
    const position = this.map.getFeatureIndex(IMPACT_CONTEXT).indexOf(id);
    return position === undefined ? undefined : this.impactContext?.features[position];
  }

  public highlight(level: UrbaneLevel, ids: AutkId[]): void {
    this.map.setSelection(level, ids);
    this.map.draw();
  }

  public showBuildings(collection: FeatureCollection): void {
    this.map.loadCollection('active_buildings', { collection, type: 'buildings' });
    this.syncNeighborhoods('active_buildings');
    this.map.updateRenderInfo('active_buildings', { isSkip: false, isClick: true });
    const bounds = computeBoundingBox(collection);
    if (bounds) this.map.fitBounds([bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat]);
    this.map.draw();
  }

  public showNeighborhoods(): void {
    this.map.removeLayer('active_buildings');
    this.syncNeighborhoods('neighborhoods');
    this.map.fitBounds();
    this.map.draw();
  }

  public beginImpact(context: FeatureCollection): void {
    this.impactContext = context;
    this.map.updateRenderInfo('active_buildings', { isSkip: true, isClick: false });
    this.map.loadCollection(IMPACT_CONTEXT, { collection: context, type: 'buildings' });
    this.map.updateRenderInfo(IMPACT_CONTEXT, { isClick: true, color: { r: 182, g: 192, b: 196, alpha: 1 } });
    this.map.updateColorMap(IMPACT_CONTEXT, {
      colorMap: {
        type: 'categorical',
        colors: Object.values(BUILDING_COLORS),
        domainSpec: { type: ColorMapDomainStrategy.USER, params: Object.keys(BUILDING_COLORS) },
      },
    });
  }

  public showImpact(
    site: Feature,
    proposal: Feature | null,
    targetId: string | undefined,
    view: ImpactView,
    changes: VisibilityChange[],
  ): void {
    if (!this.impactContext) return;
    const geometry = view === 'existing' ? site : proposal;
    // Computing impact updates the colors without reloading the proposed geometry.
    if (this.renderedSite !== geometry) {
      if (this.renderedSite) this.map.removeLayer(IMPACT_SITE);
      if (geometry) {
        this.map.loadCollection(IMPACT_SITE, {
          collection: { type: 'FeatureCollection', features: [geometry] },
          type: 'buildings',
        });
        this.map.updateRenderInfo(IMPACT_SITE, { color: { r: 218, g: 153, b: 33, alpha: 1 } });
      }
      this.renderedSite = geometry ?? undefined;
    }
    const byId = displayedChanges(view, changes);
    const features = this.impactContext.features.map((feature) => {
      const id = buildingId(feature);
      const delta = id !== undefined ? byId.get(id) : undefined;
      const kind = impactClass(delta, targetId !== undefined && id === targetId);
      // Keep the analysis boundary out of the map while preserving separate counts in the summary.
      return {
        ...feature,
        properties: {
          impact: kind === 'No measured change' || kind === 'Not analyzed' ? 'Other buildings' : kind,
        },
      };
    });
    this.map.updateThematic(IMPACT_CONTEXT, {
      collection: { ...this.impactContext, features },
      property: 'properties.impact',
    });
    this.map.updateRenderInfo(IMPACT_CONTEXT, { isColorMap: targetId !== undefined || byId.size > 0 });
    this.map.draw();
  }

  public showSkyImpact(
    roads: FeatureCollection | undefined,
    changes: VisibilityChange[],
    view: ImpactView,
    computed: boolean,
  ): void {
    if (!roads) {
      if (!this.impactRoads) return;
      this.map.removeLayer(IMPACT_ROADS);
      this.impactRoads = undefined;
      this.map.updateRenderInfo('table_osm_roads', { isSkip: !this.roadsVisible });
      this.map.updateRenderInfo(IMPACT_CONTEXT, { isClick: true });
      this.map.draw();
      return;
    }
    if (this.impactRoads !== roads) {
      if (this.impactRoads) this.map.removeLayer(IMPACT_ROADS);
      this.map.loadCollection(IMPACT_ROADS, { collection: roads, type: 'polylines' });
      this.map.updateColorMap(IMPACT_ROADS, {
        colorMap: {
          type: 'categorical',
          colors: Object.values(ROAD_COLORS),
          domainSpec: { type: ColorMapDomainStrategy.USER, params: Object.keys(ROAD_COLORS) },
        },
      });
      this.impactRoads = roads;
    }
    const byId = displayedChanges(view, computed ? changes : []);
    const features = roads.features.map((feature) => {
      const delta = byId.get(feature.properties?.[ROAD_IMPACT_ID]);
      return {
        ...feature,
        properties: {
          impact: impactClass(delta),
        },
      };
    });
    this.map.updateRenderInfo('table_osm_roads', { isSkip: true });
    this.map.updateThematic(IMPACT_ROADS, { collection: { ...roads, features }, property: 'properties.impact' });
    this.map.updateRenderInfo(IMPACT_CONTEXT, { isClick: false });
    this.map.updateRenderInfo(IMPACT_ROADS, { isColorMap: true, polylinesWidth: 6, isClick: true });
    this.map.draw();
  }

  public highlightSkyImpact(index: number): void {
    this.map.setSelection(IMPACT_SITE, []);
    this.map.setSelection(IMPACT_CONTEXT, []);
    this.map.setSelection(IMPACT_ROADS, this.map.getFeatureIndex(IMPACT_ROADS).idsAt([index]));
    this.map.draw();
  }

  public highlightImpactSite(): void {
    this.map.setSelection(IMPACT_CONTEXT, []);
    if (this.renderedSite) this.map.setSelection(IMPACT_SITE, this.map.getFeatureIndex(IMPACT_SITE).idsAt([0]));
    this.map.draw();
  }

  public highlightImpact(index: number): void {
    this.map.setSelection(IMPACT_SITE, []);
    this.map.setSelection(IMPACT_CONTEXT, this.map.getFeatureIndex(IMPACT_CONTEXT).idsAt(index < 0 ? [] : [index]));
    this.map.draw();
  }

  public endImpact(): void {
    if (!this.impactContext) return;
    this.showSkyImpact(undefined, [], 'existing', false);
    this.map.removeLayer(IMPACT_CONTEXT);
    if (this.renderedSite) this.map.removeLayer(IMPACT_SITE);
    this.impactContext = undefined;
    this.renderedSite = undefined;
    this.map.updateRenderInfo('active_buildings', { isSkip: false, isClick: true });
    this.map.draw();
  }

  public onCameraEnd(handler: (cam: CameraPose) => void): void {
    this.map.events.on(MapEvent.CAMERA, (e) => {
      if (e.phase === 'end' && e.source === 'pointer') {
        handler(readCameraPose(this.map));
      }
    });
  }

  public setCamera(cam: CameraPose | null): void {
    if (cam) {
      applyCameraPose(this.map, cam);
    } else {
      this.map.fitBounds();
    }
    this.map.draw();
  }
}
