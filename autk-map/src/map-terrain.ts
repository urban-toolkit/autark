/**
 * @module map-terrain
 * Terrain-mode map render-path orchestration.
 *
 * This module coordinates the high-level terrain frame: overlay rendering,
 * terrain mesh rendering, terrain-aware building compositing, and terrain-mode
 * picking. Low-level terrain GPU resources are owned by `TerrainRenderer`.
 */

import { Camera } from '@urban-toolkit/autk-core';
import { worldUnitsPerPixel } from './map-camera';

import { Layer } from './layer';
import { LayerManager } from './layer-manager';
import { Triangles3DLayer } from './layer-triangles3D';
import { Triangles2DLayer } from './layer-triangles2D';
import { RasterLayer } from './layer-raster';
import { TileLayer } from './layer-tiles';
import type { TerrainImageryDetail } from './tile-selection';
import { MapStyle } from './map-style';
import { MapPickingController } from './map-picking';
import type { PendingPick } from './map-picking';
import { PipelineBuildingSSAO } from './pipeline-triangle-ssao';
import { Renderer } from './renderer';
import { TerrainRenderer } from './renderer-terrain';
import type { TerrainDebugOptions } from './renderer-terrain';
import { heightAt, isStreamingHeightSource } from './height-source';
import type { HeightSource } from './height-source';

/** Maximum requested overlay texture dimension before clamping to device limits. */
const TERRAIN_OVERLAY_TEXTURE_SIZE = 4096;

/** Samples per side of the ground in view, to find how near its highest point is. */
const OVERLAY_HEIGHT_SAMPLES = 16;

/** Pixel rectangle inside the overlay texture used for the current visible bounds. */
type OverlayPixelRect = { x: number; y: number; width: number; height: number };

/**
 * Coordinates one terrain-mode map frame.
 *
 * The render path projects regular map layers into an offscreen overlay texture,
 * renders that overlay over terrain geometry, then composites terrain-aware 3D
 * layers and resolves picking.
 */
export class TerrainMapRenderPath {
    /** Low-level terrain mesh renderer rebuilt when overlay views change. */
    private terrainRenderer: TerrainRenderer | null = null;
    /** Optional frozen world bounds used to draw overlay bounds debug geometry. */
    private frozenTerrainOverlayBounds: [number, number, number, number] | null = null;
    /** Camera XY position captured with frozen debug bounds. */
    private frozenTerrainCameraPosition: [number, number] | null = null;
    /** Height data sampled by terrain, buildings and picking. */
    private readonly heightSource: HeightSource;
    /** Orthographic camera used to render 2D layers into the terrain overlay. */
    private readonly terrainOverlayCamera: Camera = new Camera();
    /** Runtime terrain debug flags forwarded to the low-level terrain renderer. */
    private terrainDebug: Required<TerrainDebugOptions> = {
        showMesh: false,
        enableCulling: true,
        freezeLod: false,
    };

    /**
     * Creates a terrain render path and initializes terrain GPU resources.
     *
     * @param renderer Shared renderer that owns frame and overlay targets.
     * @param camera Main perspective camera used for terrain rendering.
     * @param layerManager Ordered layer source used for overlays and buildings.
     * @param picking Shared picking helper for readback and event emission.
     * @param style Instance-specific style used for terrain water and overlay colors.
     * @param heightSource Height source sampled by terrain and buildings.
     * @param requestRender Schedules another frame when GPU work that lands after a frame changes what the next one draws.
     * @throws If renderer overlay texture views cannot be created by the renderer.
     * @example
     * const terrainPath = new TerrainMapRenderPath(renderer, camera, layers, picking, style, heightSource, () => map.requestRender());
     */
    constructor(
        /** Shared renderer used to create render passes and submit commands. */
        private readonly renderer: Renderer,
        /** Main map camera used for terrain and 3D layer rendering. */
        private readonly camera: Camera,
        /** Ordered collection of layers drawn into the terrain frame. */
        private readonly layerManager: LayerManager,
        /** Shared picking helper used before and after terrain picking passes. */
        private readonly picking: MapPickingController,
        /** Instance-specific style used for terrain water and overlay colors. */
        private readonly style: MapStyle,
        heightSource: HeightSource,
        /** Schedules another frame when a GPU readback changes what the next frame draws. */
        private readonly requestRender: () => void,
        /** Maximum imagery-overlay edge; fixed GeoTIFF terrain retains its previous default. */
        private readonly maximumOverlaySize = TERRAIN_OVERLAY_TEXTURE_SIZE,
        fitInitialView = true,
        /** Optional internal 2D overlay layers (such as native selection polygons) draped on top of terrain. */
        private readonly getOverlayLayers?: (outlineWidthWorld: number, unitsPerPx: number) => readonly Layer[],
        /** Draws what the drawing tools show, over the whole map. */
        private readonly drawShapes?: () => void,
    ) {
        this.heightSource = heightSource;
        const overlaySize = this.getTerrainOverlayTextureSize();
        this.renderer.configureOverlayTexture(overlaySize, overlaySize);
        this.rebuildTerrainRenderer();
        if (fitInitialView) this.fitCameraToTerrainBounds();
    }

    /** Highest elevation in the active terrain source, in workspace units. */
    get maxHeight(): number { return this.heightSource.maxHeight; }

    /** Terrain elevation at local workspace `(x, y)`, matching the terrain shader. */
    sampleHeight(x: number, y: number): number {
        return heightAt(this.heightSource, x, y);
    }

    /**
     * Intersects a world-space ray `origin + t * direction` with the terrain heightfield.
     *
     * Uses coarse marching across the terrain height slab followed by binary refinement
     * so tilted clicks hit the visible hillside rather than the flat `z = 0` plane behind it.
     */
    raycast(
        origin: readonly [number, number, number],
        direction: readonly [number, number, number],
        maxDistance: number,
    ): [number, number, number] | null {
        if (!(maxDistance > 0)) return null;
        const [ox, oy, oz] = origin;
        const [dx, dy, dz] = direction;
        const maxZ = Math.max(this.heightSource.maxHeight, 0) + 1;
        const minZ = Math.min(this.heightSource.minHeight, 0) - 1;

        let tStart = 0;
        let tEnd = maxDistance;
        if (dz < -1e-6) {
            if (oz > maxZ) tStart = Math.max(tStart, (maxZ - oz) / dz);
            tEnd = Math.min(tEnd, (minZ - oz) / dz);
        } else if (dz > 1e-6) {
            if (oz > maxZ) return null;
            tEnd = Math.min(tEnd, (maxZ - oz) / dz);
        } else if (oz > maxZ) {
            return null;
        }
        if (!(tEnd > tStart)) return null;

        const steps = 128;
        const span = tEnd - tStart;
        const sampleDiff = (t: number): number => {
            const x = ox + dx * t;
            const y = oy + dy * t;
            const z = oz + dz * t;
            return z - heightAt(this.heightSource, x, y);
        };

        let prevT = tStart;
        let prevDiff = sampleDiff(prevT);
        if (prevDiff <= 0) {
            return [ox + dx * prevT, oy + dy * prevT, oz + dz * prevT];
        }

        for (let i = 1; i <= steps; i++) {
            // Mild quadratic spacing puts denser samples near the camera while still covering the full ray.
            const u = i / steps;
            const t = tStart + span * (0.35 * u + 0.65 * u * u);
            const diff = sampleDiff(t);
            if (diff <= 0) {
                let lo = prevT;
                let hi = t;
                for (let iter = 0; iter < 18; iter++) {
                    const mid = 0.5 * (lo + hi);
                    if (sampleDiff(mid) <= 0) hi = mid;
                    else lo = mid;
                }
                const hitT = 0.5 * (lo + hi);
                const hx = ox + dx * hitT;
                const hy = oy + dy * hitT;
                return [hx, hy, heightAt(this.heightSource, hx, hy)];
            }
            prevT = t;
            prevDiff = diff;
        }
        void prevDiff;
        return null;
    }

    /**
     * Renders one terrain-mode frame.
     *
     * The frame renders visible non-3D layers into an overlay texture, draws the
     * terrain, records terrain depth, composites terrain-aware buildings, and
     * resolves a pending picking request when present.
     *
     * @returns Nothing. GPU commands are submitted through the renderer.
     * @throws Propagates renderer or layer errors to the caller's frame guard.
     * @example
     * terrainPath.renderFrame();
     */
    renderFrame(): void {
        const terrain = this.terrainRenderer;
        if (!terrain) {
            return;
        }

        this.renderer.start();
        this.updateStreamingHeights();
        const overlaySize = this.getTerrainOverlayTextureSize();
        const overlayResized = this.renderer.configureOverlayTexture(overlaySize, overlaySize);
        if (overlayResized) {
            this.rebuildTerrainRenderer();
        }
        const activeTerrain = this.terrainRenderer;
        if (!activeTerrain) {
            return;
        }
        const surfaces = this.layerManager.layers.filter((layer): layer is Triangles2DLayer =>
            layer instanceof Triangles2DLayer && layer.layerInfo.typeLayer === 'surface');
        const imagery = this.layerManager.layers.some(layer => !layer.layerRenderInfo.isSkip
            && (layer.layerInfo.typeLayer === 'tiles' || layer instanceof RasterLayer && layer.rasterMode === 'rgb'));
        activeTerrain.setSurfaceGeometry(!imagery && surfaces.length
            ? surfaces.filter(layer => !layer.layerRenderInfo.isSkip) : null);
        const pendingPick = this.picking.consumePendingPick();
        const fallbackBounds = this.computeTerrainVisibleBounds(activeTerrain.bounds);
        const waterColor = this.getTerrainWaterColor();
        activeTerrain.update(this.camera, fallbackBounds, [0, 0, 1, 1], waterColor, this.terrainDebug);
        const reducedBounds = activeTerrain.visibleBounds;
        const overlayBounds = reducedBounds && this.isUsableTerrainOverlayBounds(reducedBounds, fallbackBounds, activeTerrain.bounds)
            ? reducedBounds
            : fallbackBounds;
        const overlayPixelRect = this.computeTerrainOverlayPixelRect(overlayBounds);
        const overlayUvRect: [number, number, number, number] = [
            overlayPixelRect.x / this.renderer.overlayWidth,
            overlayPixelRect.y / this.renderer.overlayHeight,
            overlayPixelRect.width / this.renderer.overlayWidth,
            overlayPixelRect.height / this.renderer.overlayHeight,
        ];

        try {
            activeTerrain.encodeVisibleBoundsReduction(this.renderer.commandEncoder);
        } catch (error) {
            console.warn('Terrain visible bounds prepass failed; using fallback bounds:', error);
        }
        this.terrainOverlayCamera.setOrthographicBounds(
            overlayBounds[0],
            overlayBounds[2],
            overlayBounds[1],
            overlayBounds[3],
        );
        // Layers that choose detail by pixels (tile layers) read the viewport, so it
        // is the pixel rectangle the overlay is drawn into.
        this.terrainOverlayCamera.resize(overlayPixelRect.width, overlayPixelRect.height);

        const overlayViewport = [overlayPixelRect.width, overlayPixelRect.height] as const;
        const imageryDetail: TerrainImageryDetail = {
            camera: this.camera,
            viewport: [this.renderer.pixelWidth, this.renderer.pixelHeight],
            heightAt: (x, y) => heightAt(activeTerrain.heightSource, x, y),
        };
        let extraOverlayLayers: readonly Layer[] = [];
        if (this.getOverlayLayers) {
            const overlayUnitsPerTexel = Math.max(
                (overlayBounds[2] - overlayBounds[0]) / Math.max(overlayPixelRect.width, 1),
                (overlayBounds[3] - overlayBounds[1]) / Math.max(overlayPixelRect.height, 1),
            );
            // In perspective the terrain at the center of the view sets the scale: the framing distance counts from sea level.
            const { origin, direction, maxDistance } = this.camera.getWorldRay(0.5, 0.5);
            const center = this.camera.getProjection() === 'perspective' ? this.raycast(origin, direction, maxDistance) : null;
            const viewDist = center
                ? Math.hypot(center[0] - origin[0], center[1] - origin[1], center[2] - origin[2])
                : this.camera.saveState().framingDistance;
            const cssHeight = Math.max(1, this.renderer.pixelHeight / Math.max(1, this.renderer.devicePixelRatio));
            const unitsPerCssPx = worldUnitsPerPixel(this.camera, cssHeight, viewDist);
            const overlayOutlineWidth = Math.max(2.5 * unitsPerCssPx, 2.5 * overlayUnitsPerTexel, 1);
            extraOverlayLayers = this.getOverlayLayers(overlayOutlineWidth, Math.max(unitsPerCssPx, overlayUnitsPerTexel));
        }

        this.layerManager.layers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                if (layer instanceof TileLayer) layer.prepareRender(this.terrainOverlayCamera, overlayViewport, imageryDetail);
                else layer.prepareRender(this.terrainOverlayCamera, overlayViewport);
            }
        });
        extraOverlayLayers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.prepareRender(this.terrainOverlayCamera, overlayViewport);
            }
        });
        // An opaque shaded surface keeps terrain visible without imagery or data.
        const surface = this.style.getColor('surface');
        const overlayPass = this.renderer.beginOverlayRenderPass({
            r: surface.r / 255, g: surface.g / 255, b: surface.b / 255, a: 1,
        });
        overlayPass.setViewport(overlayPixelRect.x, overlayPixelRect.y, overlayPixelRect.width, overlayPixelRect.height, 0, 1);
        overlayPass.setScissorRect(overlayPixelRect.x, overlayPixelRect.y, overlayPixelRect.width, overlayPixelRect.height);
        this.layerManager.layers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.renderPass(this.terrainOverlayCamera, overlayPass);
            }
        });
        extraOverlayLayers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.renderPass(this.terrainOverlayCamera, overlayPass);
            }
        });
        for (const layer of [...this.layerManager.layers, ...extraOverlayLayers]) {
            if (layer instanceof Triangles2DLayer) layer.renderHighlightPass(this.terrainOverlayCamera, overlayPass);
        }
        overlayPass.end();
        this.renderer.encodeOverlayMipmaps(overlayPixelRect);

        activeTerrain.updateOverlay(overlayBounds, overlayUvRect);
        const terrainPass = this.renderer.beginMainRenderPass();
        // Tiles do not write depth: terrain covers the underlay even where its elevation is negative.
        for (const layer of this.layerManager.layers) {
            if (layer instanceof TileLayer && !layer.layerRenderInfo.isSkip) {
                layer.renderTerrainUnderlay(this.camera, terrainPass);
            }
        }
        activeTerrain.render(terrainPass, this.terrainDebug.showMesh);
        if (this.frozenTerrainOverlayBounds) {
            activeTerrain.renderOverlayBounds(
                terrainPass,
                this.frozenTerrainOverlayBounds,
                this.frozenTerrainCameraPosition ?? undefined,
            );
        }
        terrainPass.end();
        this.renderer.configureTerrainDepthTexture(
            2 * this.renderer.pixelWidth,
            2 * this.renderer.pixelHeight,
        );
        const terrainDepthPass = this.renderer.beginTerrainDepthRenderPass();
        activeTerrain.renderDepth(terrainDepthPass);
        terrainDepthPass.end();

        const visible3DLayers = this.layerManager.layers.filter(
            (layer): layer is Triangles3DLayer => !layer.layerRenderInfo.isSkip && layer instanceof Triangles3DLayer
        );
        if (visible3DLayers.length > 0) {
            const heightSource = activeTerrain.heightSource;
            const terrainHeightView = activeTerrain.terrainHeightTextureView;
            const geometryPassEncoder = PipelineBuildingSSAO.beginSharedGeometryPass(this.renderer);
            visible3DLayers.forEach((layer) => {
                layer.setTerrainHeightSource(heightSource, terrainHeightView);
                layer.renderSceneGeometry(this.camera, geometryPassEncoder);
            });
            geometryPassEncoder.end();

            const buildingCompositePass = this.renderer.beginMainColorRenderPass('load');
            PipelineBuildingSSAO.compositeSharedPassWithTerrainDepth(
                this.renderer,
                buildingCompositePass,
                this.renderer.terrainDepthTextureView,
            );
            buildingCompositePass.end();
        }
        this.drawShapes?.();
        let pickReadbackSlot: number | null = null;
        if (pendingPick) {
            const terrainView = [activeTerrain.heightSource.version, activeTerrain.surfaceRevision];
            if (!(pendingPick.layer instanceof Triangles3DLayer)) terrainView.push(...overlayBounds, ...overlayUvRect);
            this.picking.renderPickIfNeeded(pendingPick, this.camera, () => {
                this.renderTerrainPickingPass(pendingPick, activeTerrain, overlayPixelRect);
            }, activeTerrain, terrainView);
            pickReadbackSlot = this.picking.enqueuePickingReadback(pendingPick);
        }
        this.renderer.finish();
        this.picking.resolvePickingReadback(pendingPick, pickReadbackSlot);
        // The overlay of the next frame covers the bounds this readback finds, so new bounds need a frame.
        activeTerrain.resolveVisibleBoundsReadback(this.requestRender);
    }

    /**
     * Resets the main camera to frame the terrain bounds.
     *
     * @returns Nothing. The camera position and viewport matrices are updated.
     * @throws Never throws.
     * @example
     * terrainPath.resetCamera();
     */
    resetCamera(): void {
        this.fitCameraToTerrainBounds();
    }

    /**
     * Updates terrain debug flags used on subsequent frames.
     *
     * @param options Partial debug settings to merge with the current state.
     * @returns Nothing.
     * @throws Never throws.
     * @example
     * terrainPath.updateDebug({ showMesh: true });
     */
    updateDebug(options: Partial<TerrainDebugOptions>): void {
        this.terrainDebug = { ...this.terrainDebug, ...options };
        this.picking.invalidatePickCache();
    }

    /**
     * Toggles frozen overlay bounds debug rendering.
     *
     * The first call captures the current computed visible bounds; the next call
     * clears them.
     *
     * @returns Nothing.
     * @throws Never throws.
     * @example
     * terrainPath.toggleOverlayBoundsDebug();
     */
    toggleOverlayBoundsDebug(): void {
        if (this.frozenTerrainOverlayBounds) {
            this.frozenTerrainOverlayBounds = null;
            this.frozenTerrainCameraPosition = null;
            console.log('Terrain overlay bounds debug: cleared');
            return;
        }

        if (!this.terrainRenderer) {
            console.warn('Terrain overlay bounds debug requires terrain mode.');
            return;
        }

        this.frozenTerrainOverlayBounds = this.computeTerrainVisibleBounds(this.terrainRenderer.bounds);
        const [x, y] = this.camera.getEye();
        this.frozenTerrainCameraPosition = [x, y];
        console.log('Terrain overlay bounds debug:', this.frozenTerrainOverlayBounds, 'camera:', this.frozenTerrainCameraPosition);
    }

    /**
     * Releases terrain resources and clears terrain height bindings on 3D layers.
     *
     * @returns Nothing. Repeated calls are safe.
     * @throws Never throws.
     * @example
     * terrainPath.destroy();
     */
    destroy(): void {
        this.layerManager.layers.forEach((layer) => {
            if (layer instanceof Triangles3DLayer) {
                layer.clearTerrainHeightSource();
            }
        });
        this.terrainRenderer?.destroy();
        this.terrainRenderer = null;
        if (isStreamingHeightSource(this.heightSource)) {
            this.heightSource.destroy();
        }
    }

    /**
     * Moves a streaming height source's windows to what the camera looks at.
     *
     * Does nothing for a fixed heightfield. The centre is the ground point under
     * the view centre, kept within a few camera heights so a level view does not
     * send the windows to the horizon.
     *
     * @returns Nothing. The source's version changes when its data does.
     * @throws Never throws.
     * @example
     * terrainPath['updateStreamingHeights']();
     */
    private updateStreamingHeights(): void {
        const source = this.heightSource;
        if (!isStreamingHeightSource(source)) {
            return;
        }
        const reach = Math.max(Math.abs(this.camera.getEye()[2]) * 8, 1000);
        source.update(this.camera.getGroundPoint(0.5, 0.5, reach));
    }

    /**
     * Resolves the overlay texture size allowed by the current GPU device.
     *
     * @returns Clamped square texture dimension in pixels.
     * @throws Never throws.
     * @example
     * const size = terrainPath['getTerrainOverlayTextureSize']();
     */
    private getTerrainOverlayTextureSize(): number {
        return Math.min(this.maximumOverlaySize, this.renderer.device.limits.maxTextureDimension2D);
    }

    /**
     * Recreates the low-level terrain renderer with current overlay texture views.
     *
     * @returns Nothing. Existing terrain GPU resources are destroyed first.
     * @throws If terrain GPU resource creation fails.
     * @example
     * terrainPath['rebuildTerrainRenderer']();
     */
    private rebuildTerrainRenderer(): void {
        this.terrainRenderer?.destroy();
        this.terrainRenderer = new TerrainRenderer(
            this.renderer.device,
            this.renderer.canvasFormat,
            'depth32float',
            this.renderer.sampleCount,
            this.heightSource,
            this.renderer.overlayTextureView,
            this.renderer.overlayPickingTextureView,
        );
    }

    /**
     * Positions the main camera so the terrain bounds fit the viewport.
     *
     * @returns Nothing. The camera is reset and resized using renderer pixels.
     * @throws Never throws.
     * @example
     * terrainPath['fitCameraToTerrainBounds']();
     */
    private fitCameraToTerrainBounds(): void {
        // A streaming terrain spans a continent-sized window; frame its finest window instead.
        const finest = this.heightSource.levels[0]!;
        const bounds = isStreamingHeightSource(this.heightSource)
            ? [
                finest.originX,
                finest.originY,
                finest.originX + (finest.width - 1) * finest.cellSizeX,
                finest.originY + (finest.height - 1) * finest.cellSizeY,
            ]
            : this.heightSource.bounds;
        const width = Math.max(bounds[2] - bounds[0], 1);
        const height = Math.max(bounds[3] - bounds[1], 1);
        const centerX = (bounds[0] + bounds[2]) * 0.5;
        const centerY = (bounds[1] + bounds[3]) * 0.5;
        const aspect = Math.max(this.renderer.pixelWidth / Math.max(this.renderer.pixelHeight, 1), 1e-6);
        const halfFovTangent = Math.tan(this.camera.getFovyRadians() * 0.5);
        const distanceForHeight = height / (2 * halfFovTangent);
        const distanceForWidth = width / (2 * halfFovTangent * aspect);
        const distance = Math.max(distanceForHeight, distanceForWidth) * 1.08;

        this.camera.resetCamera([0, 1, 0], [centerX, centerY, 0], [centerX, centerY, distance]);
        this.camera.resize(this.renderer.pixelWidth, this.renderer.pixelHeight);
    }

    /**
     * Renders the terrain-mode picking passes for one pending request.
     *
     * @param pendingPick Pending pick consumed at the start of the frame.
     * @param activeTerrain Terrain renderer used for terrain depth and picking.
     * @param overlayPixelRect Pixel rectangle occupied by the overlay in its texture.
     * @returns Nothing. The picking texture is ready for pixel readback.
     * @throws Propagates render-pass creation or layer rendering errors.
     * @example
     * const slot = terrainPath['renderTerrainPickingPass'](pendingPick, terrain, rect);
     */
    private renderTerrainPickingPass(
        pendingPick: PendingPick,
        activeTerrain: TerrainRenderer,
        overlayPixelRect: OverlayPixelRect,
    ): void {
        if (pendingPick.layer instanceof Triangles3DLayer) {
            const terrainDepthPass = this.renderer.beginPickingDepthRenderPass();
            activeTerrain.renderDepth(terrainDepthPass);
            terrainDepthPass.end();

            const buildingPickingPass = this.renderer.beginPickingRenderPass('load');
            pendingPick.layer.setTerrainHeightSource(activeTerrain.heightSource, activeTerrain.terrainHeightTextureView);
            pendingPick.layer.renderPickingPass(this.camera, buildingPickingPass);
            buildingPickingPass.end();
            return;
        }

        const overlayPickingPass = this.renderer.beginOverlayPickingRenderPass();
        overlayPickingPass.setViewport(overlayPixelRect.x, overlayPixelRect.y, overlayPixelRect.width, overlayPixelRect.height, 0, 1);
        overlayPickingPass.setScissorRect(overlayPixelRect.x, overlayPixelRect.y, overlayPixelRect.width, overlayPixelRect.height);
        pendingPick.layer.renderPickingPass(this.terrainOverlayCamera, overlayPickingPass);
        overlayPickingPass.end();

        const terrainPickingPass = this.renderer.beginPickingRenderPass();
        activeTerrain.renderPicking(terrainPickingPass);
        terrainPickingPass.end();
    }

    /**
     * Reads the style water color as normalized RGB values for terrain shading.
     *
     * @returns Normalized water color as `[r, g, b]`.
     * @throws Never throws.
     * @example
     * const color = terrainPath['getTerrainWaterColor']();
     */
    private getTerrainWaterColor(): [number, number, number] {
        const color = this.style.getColor('water');
        return [color.r / 255, color.g / 255, color.b / 255];
    }

    /**
     * Estimates world-space XY bounds visible from the current camera.
     *
     * @param terrainBounds Full terrain bounds used to limit ray distance fallback.
     * @returns Estimated visible bounds as `[minX, minY, maxX, maxY]`.
     * @throws Never throws.
     * @example
     * const bounds = terrainPath['computeTerrainVisibleBounds'](terrain.bounds);
     */
    private computeTerrainVisibleBounds(terrainBounds: readonly [number, number, number, number]): [number, number, number, number] {
        const points: Array<[number, number]> = [];
        const eye = this.camera.getEye();
        const terrainDiagonal = Math.hypot(terrainBounds[2] - terrainBounds[0], terrainBounds[3] - terrainBounds[1]);
        const maxRayDistance = Math.min(
            this.camera.getFar(),
            Math.max(Math.abs(eye[2]) * 8, terrainDiagonal * 0.05, 1),
        );
        const corners: Array<[number, number]> = [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
        ];

        for (const [x, y] of corners) {
            points.push(this.camera.getGroundPoint(x, y, maxRayDistance));
        }

        if (points.length === 0) {
            const lookAt = this.camera.getLookAt();
            points.push([lookAt[0], lookAt[1]]);
        }

        const rawMinX = Math.min(...points.map((point) => point[0]));
        const rawMaxX = Math.max(...points.map((point) => point[0]));
        const rawMinY = Math.min(...points.map((point) => point[1]));
        const rawMaxY = Math.max(...points.map((point) => point[1]));

        return [
            rawMinX,
            rawMinY,
            rawMaxX,
            rawMaxY,
        ];
    }

    /**
     * Computes the centered overlay viewport for a world-space bounds aspect, as large as the screen can show.
     *
     * @param bounds World-space overlay bounds that should fit inside the texture.
     * @returns Pixel rectangle inside the overlay texture.
     * @throws Never throws.
     * @example
     * const rect = terrainPath['computeTerrainOverlayPixelRect'](bounds);
     */
    private computeTerrainOverlayPixelRect(bounds: readonly [number, number, number, number]): OverlayPixelRect {
        const textureWidth = Math.max(1, this.renderer.overlayWidth);
        const textureHeight = Math.max(1, this.renderer.overlayHeight);
        const boundsWidth = Math.max(bounds[2] - bounds[0], 1);
        const boundsHeight = Math.max(bounds[3] - bounds[1], 1);
        // A line one texel wide needs a pixel of its own: draw no larger than the screen shows the nearest ground.
        const texelsPerUnit = Math.min(textureWidth / boundsWidth, textureHeight / boundsHeight,
            this.screenPixelsPerUnit(bounds));
        const width = Math.max(1, Math.round(boundsWidth * texelsPerUnit));
        const height = Math.max(1, Math.round(boundsHeight * texelsPerUnit));

        return {
            x: Math.floor((textureWidth - width) * 0.5),
            y: Math.floor((textureHeight - height) * 0.5),
            width,
            height,
        };
    }

    /** Pixels of the screen that a workspace unit covers on the nearest ground in view. */
    private screenPixelsPerUnit(bounds: readonly [number, number, number, number]): number {
        const atUnitDepth = this.camera.getProjectionMatrix()[5]! * this.renderer.pixelHeight / 2;
        if (this.camera.getProjection() === 'orthographic') return atUnitDepth;
        const [minX, minY, maxX, maxY] = bounds;
        const [x, y, z] = this.camera.getEye();
        // Sample the ground in view: the terrain can be much higher elsewhere.
        let top = Number.NEGATIVE_INFINITY;
        for (let i = 0; i <= OVERLAY_HEIGHT_SAMPLES; i++) {
            for (let j = 0; j <= OVERLAY_HEIGHT_SAMPLES; j++) {
                const u = i / OVERLAY_HEIGHT_SAMPLES, v = j / OVERLAY_HEIGHT_SAMPLES;
                top = Math.max(top, heightAt(this.heightSource, minX + (maxX - minX) * u, minY + (maxY - minY) * v));
            }
        }
        const beside = (value: number, min: number, max: number) => Math.max(min - value, 0, value - max);
        return atUnitDepth / Math.hypot(beside(x, minX, maxX), beside(y, minY, maxY), Math.max(z - top, 0));
    }

    /**
     * Checks whether GPU-reduced overlay bounds are safe to use this frame.
     *
     * Bounds must be finite, non-degenerate, and overlap both terrain and the
     * camera-based fallback bounds.
     *
     * @param bounds Candidate reduced bounds.
     * @param fallbackBounds Camera-derived fallback bounds.
     * @param terrainBounds Full terrain bounds.
     * @returns `true` when the candidate bounds can drive overlay rendering.
     * @throws Never throws.
     * @example
     * const usable = terrainPath['isUsableTerrainOverlayBounds'](reduced, fallback, terrain.bounds);
     */
    private isUsableTerrainOverlayBounds(
        bounds: readonly [number, number, number, number],
        fallbackBounds: readonly [number, number, number, number],
        terrainBounds: readonly [number, number, number, number],
    ): boolean {
        if (!bounds.every(Number.isFinite)) {
            return false;
        }

        const width = bounds[2] - bounds[0];
        const height = bounds[3] - bounds[1];
        if (width <= 1 || height <= 1) {
            return false;
        }

        const terrainOverlap = bounds[0] < terrainBounds[2]
            && bounds[2] > terrainBounds[0]
            && bounds[1] < terrainBounds[3]
            && bounds[3] > terrainBounds[1];
        const fallbackOverlap = bounds[0] < fallbackBounds[2]
            && bounds[2] > fallbackBounds[0]
            && bounds[1] < fallbackBounds[3]
            && bounds[3] > fallbackBounds[1];

        return terrainOverlap && fallbackOverlap;
    }
}
