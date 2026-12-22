import { legendPanel, selectionToolbar } from '@urban-toolkit/autk/map-ui';
import type { FeatureCollection, Point } from 'geojson';
import {
    AutkMap,
    MapEvent,
    TILE_SOURCES,
} from '@urban-toolkit/autk-map';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import type { AutkId, Ring } from '@urban-toolkit/autk-core';
import { applyCameraPose, readCameraPose, type CameraPose } from '../shared/camera-param';
import {
    DATASET_ACCENT_RGB,
    DEFAULT_ACCENT_RGB,
    HEATMAP_PALETTE,
    HEATMAP_TRANSFER_FUNCTION,
} from './config';
import { boundsToExtentFeatureCollection } from './data';
import type { DatasetManifest, HeatmapManifestConfig } from './data';

export const PULSE_LAYER_ID = 'pulses';
export const HEATMAP_LAYER_ID = 'Event density (both maps)';
export const EXTENT_LAYER_ID = 'extent';
export const IMAGERY_LAYER_ID = 'imagery';

export interface MapAdapter {
    init(dataset: DatasetManifest, pulses: FeatureCollection<Point>, heatmapConfig: HeatmapManifestConfig): Promise<void>;
    applyHeatmap(raster: FeatureCollection<null>): void;
    setHeatmapVisible(visible: boolean): void;
    setBasemapVisible(visible: boolean): boolean;
    hasBasemap(): boolean;
    setVisiblePulses(ids: AutkId[] | null): void;
    setHover(ids: AutkId[]): void;
    onSelection(handler: (ids: AutkId[]) => void): void;
    onHover(handler: (ids: AutkId[]) => void): void;
    onRegionsChanged(handler: (rings: Ring[]) => void): void;
    setRegions?(rings: readonly Ring[]): void;
    onCameraEnd?(handler: (cam: CameraPose) => void): void;
    setCamera?(cam: CameraPose | null): void;
    destroy(): void;
}

export class UrbanPulseMap implements MapAdapter {
    private readonly map: AutkMap;
    private maxCountDomain = 18;
    private heatmapLoaded = false;
    private heatmapVisible = true;
    private basemapLoaded = false;
    private pulseCount = 0;
    private destroyed = false;
    private regionsHandler?: (rings: Ring[]) => void;
    private suppressingRegions = false;

    public constructor(canvas: HTMLCanvasElement, showDensityLegend = false, legendContainer?: HTMLElement) {
        this.map = new AutkMap(canvas, {
            showUi: legendContainer ? false : { selection: true, selectionFlow: false, legend: showDensityLegend },
            selectionColor: '#126a82',
        });
        if (legendContainer) {
            const tools = selectionToolbar(this.map.controls.selection, { vertical: true, flow: false });
            const slot = document.createElement('div');
            slot.className = 'autk-floating-slot autk-slot-top-right';
            slot.append(tools.element);
            canvas.parentElement!.append(slot);
            const key = showDensityLegend ? legendPanel(this.map.controls.legend) : undefined;
            if (key) legendContainer.append(key.element);
            this.map.onDestroy(() => {
                key?.dispose();
                tools.dispose();
                slot.remove();
            });
        }
    }

    public async init(
        dataset: DatasetManifest,
        pulses: FeatureCollection<Point>,
        heatmapConfig: HeatmapManifestConfig,
    ): Promise<void> {
        this.maxCountDomain = heatmapConfig.maxCountDomain;
        this.pulseCount = pulses.features.length;
        await this.map.init();

        // Load a subtle extent polygon first so the map always has a fixed origin and bounds.
        this.map.loadCollection(EXTENT_LAYER_ID, {
            collection: boundsToExtentFeatureCollection(dataset.bounds),
            sourceCrs: 'EPSG:4326',
            type: 'polygons',
        });

        try {
            this.map.loadTiles(IMAGERY_LAYER_ID, { source: TILE_SOURCES.osmLight });
            this.basemapLoaded = this.map.getTileStats(IMAGERY_LAYER_ID) !== null;
        } catch {
            this.basemapLoaded = false;
        }

        this.map.updateRenderInfo(EXTENT_LAYER_ID, {
            opacity: 0.12,
            isClick: false,
            isSkip: this.basemapLoaded,
            color: { r: 196, g: 204, b: 214, alpha: 1 },
        });

        const accent = DATASET_ACCENT_RGB[dataset.id] ?? DEFAULT_ACCENT_RGB;
        this.map.loadCollection(PULSE_LAYER_ID, {
            collection: pulses,
            sourceCrs: 'EPSG:4326',
            type: 'points',
        });
        this.map.updateRenderInfo(PULSE_LAYER_ID, {
            pointSize: 180,
            color: accent,
            isClick: false,
            isHover: true,
        });

        this.map.createNamedSelection(dataset.shortLabel);
        this.map.events.on(MapEvent.NAMED_SELECTION, ({ selections }) => {
            if (this.suppressingRegions) return;
            const rings: Ring[] = [];
            for (const sel of selections) {
                for (const place of sel.places) {
                    if (place.kind === 'region') {
                        rings.push(place.ring);
                    }
                }
            }
            this.regionsHandler?.(rings);
        });

        this.map.fitBounds();
        this.map.draw();
    }

    public applyHeatmap(raster: FeatureCollection<null>): void {
        if (this.destroyed) return;

        if (!this.heatmapLoaded) {
            this.map.loadCollection(HEATMAP_LAYER_ID, {
                collection: raster,
                type: 'raster',
                property: 'band_1',
            });
            this.map.updateColorMap(HEATMAP_LAYER_ID, {
                colorMap: {
                    type: 'sequential',
                    colors: HEATMAP_PALETTE,
                    domainSpec: {
                        type: ColorMapDomainStrategy.USER,
                        params: [0, this.maxCountDomain],
                    },
                },
            });
            this.map.updateRaster(HEATMAP_LAYER_ID, {
                collection: raster,
                property: 'band_1',
                transferFunction: HEATMAP_TRANSFER_FUNCTION,
            });
            this.map.updateRenderInfo(HEATMAP_LAYER_ID, {
                isColorMap: true,
                opacity: 0.85,
                isSkip: !this.heatmapVisible,
            });
            this.map.setLayerOrder([
                EXTENT_LAYER_ID,
                ...(this.basemapLoaded ? [IMAGERY_LAYER_ID] : []),
                HEATMAP_LAYER_ID,
                PULSE_LAYER_ID,
            ]);
            this.heatmapLoaded = true;
        } else {
            this.map.updateRaster(HEATMAP_LAYER_ID, {
                collection: raster,
                property: 'band_1',
                transferFunction: HEATMAP_TRANSFER_FUNCTION,
            });
        }

        this.map.draw();
    }

    public setHeatmapVisible(visible: boolean): void {
        this.heatmapVisible = visible;
        if (this.destroyed || !this.heatmapLoaded) return;
        this.map.updateRenderInfo(HEATMAP_LAYER_ID, { isSkip: !visible });
        this.map.draw();
    }

    public setBasemapVisible(visible: boolean): boolean {
        if (this.destroyed) return false;
        if (visible && !this.basemapLoaded) {
            try {
                this.map.loadTiles(IMAGERY_LAYER_ID, { source: TILE_SOURCES.osmLight });
                this.basemapLoaded = this.map.getTileStats(IMAGERY_LAYER_ID) !== null;
                if (this.basemapLoaded) {
                    this.map.setLayerOrder([
                        EXTENT_LAYER_ID,
                        IMAGERY_LAYER_ID,
                        ...(this.heatmapLoaded ? [HEATMAP_LAYER_ID] : []),
                        PULSE_LAYER_ID,
                    ]);
                }
            } catch {
                this.basemapLoaded = false;
            }
        }
        if (!this.basemapLoaded) return false;
        this.map.updateRenderInfo(IMAGERY_LAYER_ID, { isSkip: !visible });
        this.map.updateRenderInfo(EXTENT_LAYER_ID, { isSkip: visible, opacity: 0.15 });
        this.map.draw();
        return true;
    }

    public hasBasemap(): boolean {
        return this.basemapLoaded;
    }

    /** Null shows every pulse; an empty array hides every pulse in this view. */
    public setVisiblePulses(ids: AutkId[] | null): void {
        if (this.destroyed) return;
        const hidden: AutkId[] = [];
        if (ids !== null) {
            const visible = new Set(ids);
            const index = this.map.getFeatureIndex(PULSE_LAYER_ID);
            for (let i = 0; i < this.pulseCount; i++) {
                const id = index.idAt(i)!;
                if (!visible.has(id)) hidden.push(id);
            }
        }
        this.map.setSkipped(PULSE_LAYER_ID, hidden);
        this.map.draw();
    }

    public setHover(ids: AutkId[]): void {
        if (this.destroyed) return;
        this.map.setHover(PULSE_LAYER_ID, ids);
    }

    public onSelection(handler: (ids: AutkId[]) => void): void {
        this.map.events.on(MapEvent.CLICK, ({ layerId, selection }) => {
            if (layerId === PULSE_LAYER_ID) {
                handler(selection);
            }
        });
    }

    public onHover(handler: (ids: AutkId[]) => void): void {
        this.map.events.on(MapEvent.HOVER, ({ layerId, selection, source }) => {
            if (source !== 'pointer') return;
            if (layerId === PULSE_LAYER_ID) {
                handler(selection);
            }
        });
    }

    public onRegionsChanged(handler: (rings: Ring[]) => void): void {
        this.regionsHandler = handler;
    }

    public setRegions(rings: readonly Ring[]): void {
        if (this.destroyed) return;
        const active = this.map.activeNamedSelection ?? this.map.namedSelections[0] ?? this.map.createNamedSelection();
        this.suppressingRegions = true;
        try {
            for (const place of [...active.places]) {
                if (place.kind === 'region') active.removePlace(place);
            }
            for (const ring of rings) {
                active.addPlace({ kind: 'region', ring });
            }
        } finally {
            this.suppressingRegions = false;
        }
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
        if (this.destroyed) return;
        if (cam) {
            applyCameraPose(this.map, cam);
        } else {
            this.map.fitBounds();
        }
        this.map.draw();
    }

    public destroy(): void {
        if (this.destroyed) return;
        this.destroyed = true;
        this.map.destroy();
    }
}
