import type { FeatureCollection, Geometry } from 'geojson';
import type { AutkDb } from '@urban-toolkit/autk-db';
import {
    AutkMap,
    MapEvent,
    RegionDrawer,
    RegionDrawerEvent,
    TILE_SOURCES,
    type DrawTool,
} from '@urban-toolkit/autk-map';
import { ColorMapDomainStrategy, type ColorRGB } from '@urban-toolkit/autk-core';
import { BUILDINGS_LAYER, ROADS_LAYER } from './db';
import type { RoiPolygon } from './metrics';
import { applyCameraPose, readCameraPose, type CameraPose } from '../../shared/camera-param';

const BUILDING_BLUE: ColorRGB = { r: 40, g: 60, b: 112, alpha: 1 };

export class ShadowsMap {
    private readonly map: AutkMap;
    private readonly canvas: HTMLCanvasElement;
    private drawer?: RegionDrawer;
    private activeRasterLayerId: string | null = null;

    public constructor(canvas: HTMLCanvasElement) {
        this.canvas = canvas;
        this.map = new AutkMap(canvas);
    }

    public async init(
        layers: ReturnType<AutkDb['getLayersMetadata']>,
        getLayer: (name: string) => Promise<FeatureCollection<Geometry | null>>,
        roads: FeatureCollection,
        buildings: FeatureCollection,
    ): Promise<void> {
        await this.map.init();
        for (const layer of layers) {
            const collection =
                layer.name === ROADS_LAYER
                    ? roads
                    : layer.name === BUILDINGS_LAYER
                      ? buildings
                      : await getLayer(layer.name);
            this.map.loadCollection(layer.name, {
                collection,
                type: layer.type,
                loadConfig: layer.type === 'buildings' ? { buildingsZeroHeight: true } : undefined,
            });
        }
        this.map.updateRenderInfo(BUILDINGS_LAYER, { isClick: false, color: BUILDING_BLUE });
        this.map.updateRenderInfo(ROADS_LAYER, { isClick: false, isColorMap: false });
        if (typeof this.map.loadTiles === 'function') {
            this.map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });
            if (this.map.getTileStats?.('imagery') !== null) {
                this.map.updateRenderInfo('table_osm_surface', { isSkip: true });
                this.map.updateRenderInfo('table_osm_water', { opacity: 0.45 });
                this.map.updateRenderInfo('table_osm_parks', { opacity: 0.45 });
            }
        }
        this.map.fitBounds();
        this.map.draw();
    }

    public onBuildingSelection(onSelection: (id: number | null) => void): void {
        this.map.events.on(MapEvent.CLICK, ({ selection, layerId }) => {
            if (layerId !== BUILDINGS_LAYER) return;
            const [position] = this.map.getFeatureIndex(layerId).positionsOf(selection);
            onSelection(position ?? null);
        });
    }

    public enableRoiDrawing(onRoi: (ring: RoiPolygon) => void): void {
        if (this.drawer || !this.canvas.parentElement) return;
        this.drawer = new RegionDrawer(this.map, this.canvas.parentElement, { color: () => '#d95f02' });
        this.drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
            this.drawer?.setTool('none');
            onRoi(ring);
        });
    }

    public setRoiTool(tool: DrawTool): void {
        this.drawer?.setTool(tool);
    }

    /** Keeps the map clean after the ROI polygon is committed (only the masked shadow raster is shown). */
    public showRoiPolygon(_ring: RoiPolygon | null): void {
        this.map.draw();
    }

    private ensureRasterLayer(
        layerId: string,
        raster: FeatureCollection<null>,
        property: string,
        opacity: number,
    ): void {
        if (this.activeRasterLayerId && this.activeRasterLayerId !== layerId) {
            this.map.removeLayer(this.activeRasterLayerId);
            this.activeRasterLayerId = null;
        }
        if (!this.activeRasterLayerId) {
            this.map.loadCollection(layerId, { collection: raster, type: 'raster', property });
            this.map.updateRenderInfo(layerId, { isColorMap: true, opacity });
            this.activeRasterLayerId = layerId;
        }
    }

    public showAccrualPreview(
        raster: FeatureCollection<null>,
        buildings: FeatureCollection,
        values: ReadonlyMap<string, number>,
        mode: 'gross' | 'continuous',
        minValue = 0,
        maxValue = 60,
    ): void {
        this.map.updateRenderInfo(ROADS_LAYER, { isColorMap: false });
        const layerId = mode === 'continuous' ? 'Continuous shadow (min)' : 'Gross shadow (min)';
        this.ensureRasterLayer(layerId, raster, mode, 0.7);
        const lo = Number.isFinite(minValue) ? Math.max(0, minValue) : 0;
        const hi = Math.max(lo + 1e-3, Number.isFinite(maxValue) ? maxValue : lo + 1);
        const colorMap = {
            type: 'sequential' as const,
            colors: ['#f5f2e8', '#283c70'] as const,
            domainSpec: { type: ColorMapDomainStrategy.USER as const, params: [lo, hi] },
        };
        this.map.updateColorMap(layerId, { colorMap });
        this.map.updateRaster(layerId, {
            collection: raster,
            property: mode,
            transferFunction: { mode: 'far-zero', zeroCenter: 0, opacityMin: 0, opacityMax: 1, gamma: 1 },
        });
        if (values.size) {
            const features = buildings.features.map((feature) => ({
                ...feature,
                properties: {
                    ...feature.properties,
                    shadowPreview: values.get(String(feature.properties?.building_id ?? feature.id)),
                },
            }));
            this.map.updateColorMap(BUILDINGS_LAYER, { colorMap });
            this.map.updateThematic(BUILDINGS_LAYER, {
                collection: { ...buildings, features },
                property: 'properties.shadowPreview',
            });
            this.map.updateRenderInfo(BUILDINGS_LAYER, { isColorMap: true });
        } else this.map.updateRenderInfo(BUILDINGS_LAYER, { isColorMap: false, color: BUILDING_BLUE });
        this.map.draw();
    }

    public showBuildingAttribution(
        buildings: FeatureCollection,
        values: ReadonlyMap<string, number>,
        maxAreaM2: number,
    ): void {
        const hi = Math.max(1, Number.isFinite(maxAreaM2) ? maxAreaM2 : 1);
        const features = buildings.features.map((feature) => {
            const id = String(feature.properties?.building_id ?? feature.id);
            return {
                ...feature,
                properties: {
                    ...feature.properties,
                    shadowAttribution: values.get(id) ?? 0,
                },
            };
        });
        this.map.updateColorMap(BUILDINGS_LAYER, {
            colorMap: {
                type: 'sequential',
                colors: ['#f5f2e8', '#f4a261', '#c0392b'],
                domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, hi] },
            },
        });
        this.map.updateThematic(BUILDINGS_LAYER, {
            collection: { ...buildings, features },
            property: 'properties.shadowAttribution',
        });
        this.map.updateRenderInfo(BUILDINGS_LAYER, { isColorMap: true });
        this.map.draw();
    }

    public highlightBuildingBySourceId(buildings: FeatureCollection, sourceId: string | null): void {
        if (sourceId === null) {
            this.map.setSelection(BUILDINGS_LAYER, []);
            this.map.draw();
            return;
        }
        const index = buildings.features.findIndex((f) => String(f.properties?.building_id ?? f.id) === sourceId);
        this.map.setSelection(
            BUILDINGS_LAYER,
            this.map.getFeatureIndex(BUILDINGS_LAYER).idsAt(index >= 0 ? [index] : []),
        );
        this.map.draw();
    }

    public setBuildingPicking(enabled: boolean): void {
        this.map.updateRenderInfo(BUILDINGS_LAYER, { isClick: enabled });
        this.map.draw();
    }

    public updateBuildingsGeometry(buildings: FeatureCollection): void {
        // Both preview and impact rasters belong to the previous geometry.
        if (this.activeRasterLayerId) {
            this.map.removeLayer(this.activeRasterLayerId);
            this.activeRasterLayerId = null;
        }
        this.map.removeLayer(BUILDINGS_LAYER);
        this.map.loadCollection(BUILDINGS_LAYER, {
            collection: buildings,
            type: 'buildings',
            loadConfig: { buildingsZeroHeight: true },
        });
        this.map.updateRenderInfo(BUILDINGS_LAYER, { isColorMap: false, isClick: false, color: BUILDING_BLUE });
        this.map.draw();
    }

    /** Removes the active Impact raster without affecting a standard shadow preview. */
    public clearScenarioDiff(): void {
        if (
            this.activeRasterLayerId === 'Gross shadow impact (min)' ||
            this.activeRasterLayerId === 'Continuous shadow impact (min)'
        ) {
            this.map.removeLayer(this.activeRasterLayerId);
            this.activeRasterLayerId = null;
            this.map.draw();
        }
    }

    public showScenarioDiff(
        diffRaster: FeatureCollection<null>,
        removedMaxValue: number,
        addedMaxValue: number,
        mode: 'gross' | 'continuous' = 'gross',
    ): void {
        this.map.updateRenderInfo(ROADS_LAYER, { isColorMap: false });
        this.map.updateRenderInfo(BUILDINGS_LAYER, { isColorMap: false, color: BUILDING_BLUE });
        const layerId = mode === 'continuous' ? 'Continuous shadow impact (min)' : 'Gross shadow impact (min)';
        this.ensureRasterLayer(layerId, diffRaster, 'delta', 0.78);
        const removedBound = Math.max(1e-3, Number.isFinite(removedMaxValue) ? removedMaxValue : 1);
        const addedBound = Math.max(1e-3, Number.isFinite(addedMaxValue) ? addedMaxValue : 1);
        // Blue = removed shadow (more sun, delta < 0); Red = added shadow (less sun, delta > 0).
        // Independent bounds keep smaller blue changes visible beside larger red ones.
        this.map.updateColorMap(layerId, {
            colorMap: {
                type: 'diverging',
                colors: ['#2166ac', '#f7f7f7', '#b2182b'],
                domainSpec: { type: ColorMapDomainStrategy.USER, params: [-removedBound, 0, addedBound] },
            },
        });
        this.map.updateRaster(layerId, {
            collection: diffRaster,
            property: 'delta',
            transferFunction: { mode: 'far-zero', zeroCenter: 0, opacityMin: 0, opacityMax: 0.9, gamma: 0.8 },
        });
        this.map.draw();
    }

    public highlightRoads(ids: number[]): void {
        this.map.setSelection(ROADS_LAYER, this.map.getFeatureIndex(ROADS_LAYER).idsAt(ids));
        this.map.draw();
    }

    public highlightBuilding(id: number | null): void {
        this.map.setSelection(
            BUILDINGS_LAYER,
            this.map.getFeatureIndex(BUILDINGS_LAYER).idsAt(id === null ? [] : [id]),
        );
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
