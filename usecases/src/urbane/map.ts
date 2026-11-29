import type { Feature, FeatureCollection } from 'geojson';
import type { AutkDb } from '@urban-toolkit/autk-db';
import { AutkMap, MapEvent, TILE_SOURCES } from '@urban-toolkit/autk-map';
import { ColorMapDomainStrategy, computeBoundingBox, valueAtPath } from '@urban-toolkit/autk-core';
import { ROAD_SKY_VIEW_FIELD, SKY_EXPOSURE_FIELD } from './compute';
import type { UrbaneLevel } from './config';
import { buildingId } from './impact';
import type { ImpactView, VisibilityChange } from './impact';

export const IMPACT_CONTEXT = 'impact_context';
const IMPACT_SITE = 'impact_site';

export class UrbaneMap {
    private readonly map: AutkMap;
    private impactContext?: FeatureCollection;
    private renderedSite?: Feature;
    private basemapLoaded = false;

    public constructor(canvas: HTMLCanvasElement) { this.map = new AutkMap(canvas, { showUi: false }); }

    public async init(
        layers: ReturnType<AutkDb['getLayersMetadata']>,
        getLayer: (name: string) => Promise<FeatureCollection>,
        neighborhoods: FeatureCollection, roadsWithSky: FeatureCollection,
    ): Promise<void> {
        await this.map.init();
        for (const layer of layers) {
            if (layer.type === 'points' || layer.type === 'buildings') continue;
            const collection = layer.name === 'neighborhoods' ? neighborhoods
                : layer.name === 'table_osm_roads' ? roadsWithSky : await getLayer(layer.name);
            this.map.loadCollection(layer.name, { collection, type: layer.type });
        }
        this.map.updateRenderInfo('neighborhoods', { opacity: 0.75, isClick: true, isSkip: false });
        this.map.updateColorMap('table_osm_roads', { colorMap: {
            domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [5, 95] },
        } });
        this.map.updateThematic('table_osm_roads', { collection: roadsWithSky, property: `properties.${ROAD_SKY_VIEW_FIELD}` });
        this.map.updateRenderInfo('table_osm_roads', { isColorMap: true, isSkip: true });
        this.map.draw();
    }

    public setRoads(visible: boolean): void {
        this.map.updateRenderInfo('table_osm_roads', { isSkip: !visible });
        this.map.draw();
    }

    public setBasemap(visible: boolean): void {
        if (visible && !this.basemapLoaded) {
            this.map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
            this.basemapLoaded = this.map.getTileStats('imagery') !== null;
            if (!this.basemapLoaded) throw new Error('Light OSM could not be initialized. The vector map is still available.');
        }
        if (!this.basemapLoaded) return;
        this.map.updateRenderInfo('imagery', { isSkip: !visible });
        this.map.updateRenderInfo('table_osm_surface', { isSkip: visible });
        this.map.updateRenderInfo('table_osm_water', { opacity: visible ? 0.45 : 1 });
        this.map.updateRenderInfo('table_osm_parks', { opacity: visible ? 0.45 : 1 });
    }

    public updateThematic(level: UrbaneLevel, collection: FeatureCollection, column: string): void {
        const imported = column.startsWith('csv.');
        const hasValues = !imported || collection.features.some(feature => {
            const value = valueAtPath(feature.properties ?? {}, column);
            return typeof value === 'number' && Number.isFinite(value);
        });
        if (column === 'none' || !hasValues) {
            this.map.updateRenderInfo(level, { isColorMap: false });
        } else {
            this.map.updateColorMap(level, { colorMap: imported ? {
                type: 'sequential', colors: ['#eff3ff', '#6baed6', '#08519c'],
                domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
            } : {
                domainSpec: column === SKY_EXPOSURE_FIELD || column === ROAD_SKY_VIEW_FIELD
                    ? { type: ColorMapDomainStrategy.PERCENTILE, params: [5, 95] }
                    : { type: ColorMapDomainStrategy.MIN_MAX },
            } });
            this.map.updateThematic(level, { collection, property: `properties.${column}` });
            this.map.updateRenderInfo(level, { isColorMap: true });
        }
        this.map.draw();
    }

    public onSelection(onSelection: (level: string, ids: number[]) => void): void {
        this.map.events.on(MapEvent.CLICK, ({ layerId, selection }) => onSelection(layerId, selection));
    }

    public highlight(level: UrbaneLevel, ids: number[]): void {
        this.map.setSelection(level, ids);
        this.map.draw();
    }

    public showBuildings(collection: FeatureCollection): void {
        this.map.loadCollection('active_buildings', { collection, type: 'buildings' });
        this.map.updateRenderInfo('neighborhoods', { isSkip: true, isClick: false });
        this.map.updateRenderInfo('active_buildings', { isSkip: false, isClick: true });
        const bounds = computeBoundingBox(collection);
        if (bounds) this.map.fitBounds([bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat]);
        this.map.draw();
    }

    public showNeighborhoods(): void {
        this.map.removeLayer('active_buildings');
        this.map.updateRenderInfo('neighborhoods', { isSkip: false, isClick: true });
        this.map.fitBounds();
        this.map.draw();
    }

    public beginImpact(context: FeatureCollection, site?: Feature): void {
        this.impactContext = context;
        this.map.updateRenderInfo('active_buildings', { isSkip: true, isClick: false });
        this.map.loadCollection(IMPACT_CONTEXT, { collection: context, type: 'buildings' });
        this.map.updateRenderInfo(IMPACT_CONTEXT, { isClick: true, color: { r: 162, g: 175, b: 182, alpha: 1 } });
        this.map.updateColorMap(IMPACT_CONTEXT, { colorMap: {
            type: 'categorical', colors: ['#bf4225', '#2169ab', '#b6c0c4', '#687984', '#097b69'],
            domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Loss', 'Gain', 'No measured change', 'Not analyzed', 'View target'] },
        } });
        if (site) this.frameBuilding(site, 250);
    }

    public showImpact(site: Feature, proposal: Feature, targetId: string | undefined, view: ImpactView, changes: VisibilityChange[]): void {
        if (!this.impactContext) return;
        const geometry = view === 'existing' ? site : proposal;
        if (this.renderedSite !== geometry) {
            if (this.renderedSite) this.map.removeLayer(IMPACT_SITE);
            this.map.loadCollection(IMPACT_SITE, { collection: { type: 'FeatureCollection', features: [geometry] }, type: 'buildings' });
            this.map.updateRenderInfo(IMPACT_SITE, { color: { r: 218, g: 153, b: 33, alpha: 1 } });
            this.renderedSite = geometry;
        }
        const byId = new Map(changes.map(change => [change.id, change.delta]));
        const features = this.impactContext.features.map(feature => {
            const id = buildingId(feature);
            const delta = view === 'difference' && id !== undefined ? byId.get(id) : undefined;
            return { ...feature, properties: { impact: id === targetId && targetId !== undefined ? 'View target'
                : delta === undefined ? 'Not analyzed' : delta < -1e-8 ? 'Loss' : delta > 1e-8 ? 'Gain' : 'No measured change' } };
        });
        this.map.updateThematic(IMPACT_CONTEXT, { collection: { ...this.impactContext, features }, property: 'properties.impact' });
        this.map.updateRenderInfo(IMPACT_CONTEXT, { isColorMap: targetId !== undefined || view === 'difference' });
        this.map.draw();
    }

    public highlightImpact(index: number, focus = false): void {
        this.map.setSelection(IMPACT_CONTEXT, index < 0 ? [] : [index]);
        const feature = this.impactContext?.features[index];
        if (focus && feature) this.frameBuilding(feature, 160);
    }

    private frameBuilding(feature: Feature, margin: number): void {
        const bounds = computeBoundingBox(feature.geometry);
        if (!bounds) return;
        this.map.fitBounds([bounds.minLon - margin, bounds.minLat - margin, bounds.maxLon + margin, bounds.maxLat + margin]);
        const camera = this.map.camera;
        const [x, y, z] = camera.getLookAt();
        const distance = camera.getEye()[2] - z;
        camera.resetCamera([0, 0, 1], [x, y, z], [x + distance * 0.35, y - distance * 0.55, z + distance], camera.getFar(), camera.getNear());
        this.map.draw();
    }

    public endImpact(): void {
        if (!this.impactContext) return;
        this.map.removeLayer(IMPACT_CONTEXT);
        if (this.renderedSite) this.map.removeLayer(IMPACT_SITE);
        this.impactContext = undefined;
        this.renderedSite = undefined;
        this.map.updateRenderInfo('active_buildings', { isSkip: false, isClick: true });
        this.map.draw();
    }
}
