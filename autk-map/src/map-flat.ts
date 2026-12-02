/**
 * @module map-flat
 * Flat map render-path orchestration.
 *
 * This module contains the frame logic used when terrain mode is disabled. It
 * keeps the normal layer render path separate from `AutkMap` while reusing the
 * shared renderer, camera, layer manager, and picking controller.
 */

import { Camera } from '@urban-toolkit/autk-core';

import { Layer } from './layer';
import { LayerManager } from './layer-manager';
import { Triangles3DLayer } from './layer-triangles3D';
import { MapPickingController } from './map-picking';
import { PipelineBuildingSSAO } from './pipeline-triangle-ssao';
import { Renderer } from './renderer';

/** Space left around a rectangle that `fitBounds` frames, as a factor of the distance that just fits it. */
const FIT_MARGIN = 1.08;

/**
 * Coordinates one non-terrain map frame.
 *
 * The path renders visible layers, composites shared building SSAO output, and
 * resolves one pending picking request when present.
 */
export class FlatMapRenderPath {
    /**
     * Creates a flat render path using shared map services.
     *
     * @param renderer WebGPU renderer that owns frame targets and command encoders.
     * @param camera Active map camera used by all layer render passes.
     * @param layerManager Ordered source of map layers to draw.
     * @param picking Shared controller for picking readback and event emission.
     * @throws Never throws.
     * @example
     * const path = new FlatMapRenderPath(renderer, camera, layerManager, picking);
     * path.renderFrame();
     */
    constructor(
        /** WebGPU renderer used to open and submit frame passes. */
        private readonly renderer: Renderer,
        /** Active camera used for flat layer preparation and rendering. */
        private readonly camera: Camera,
        /** Ordered collection of layers participating in the frame. */
        private readonly layerManager: LayerManager,
        /** Shared picking helper used before and after render submission. */
        private readonly picking: MapPickingController,
        /** Optional internal 2D overlay layers (such as native selection polygons) rendered on the ground plane. */
        private readonly getOverlayLayers?: (outlineWidthWorld: number) => readonly Layer[],
    ) {}

    /** The rectangle last framed by {@link fitBounds}, which {@link resetCamera} returns to; `null` before one. */
    private fitted: [number, number, number, number] | null = null;

    /**
     * Resets the main camera to the default flat map view, or, once {@link fitBounds} has framed a rectangle, to that
     * framing for the canvas as it is now.
     *
     * @returns Nothing. The camera state and viewport matrices are updated.
     * @throws Never throws.
     * @example
     * flatPath.resetCamera();
     */
    resetCamera(): void {
        if (this.fitted) {
            this.frame(this.fitted);
            return;
        }
        this.camera.resetCamera([0, 1, 0], [0, 0, 0], [0, 0, 10000]);
        this.camera.resize(this.renderer.pixelWidth, this.renderer.pixelHeight);
    }

    /**
     * Positions the camera, looking straight down, so a rectangle fits the viewport with a small margin.
     *
     * The distance comes from the camera's field of view and the canvas aspect, so the rectangle fits whether the
     * canvas is wide or tall. The terrain path frames its heightfield the same way.
     *
     * @param bounds Rectangle `[minX, minY, maxX, maxY]` relative to the map origin, in the units of the layers.
     * @returns Nothing. The camera state and viewport matrices are updated.
     * @throws Never throws.
     * @example
     * flatPath.fitBounds([-5000, -3000, 5000, 3000]);
     */
    fitBounds(bounds: [number, number, number, number]): void {
        this.fitted = bounds;
        this.frame(bounds);
    }

    /** Puts the camera at the height that fits `bounds` in the viewport. */
    private frame(bounds: [number, number, number, number]): void {
        const width = Math.max(bounds[2] - bounds[0], 1);
        const height = Math.max(bounds[3] - bounds[1], 1);
        const centerX = (bounds[0] + bounds[2]) * 0.5;
        const centerY = (bounds[1] + bounds[3]) * 0.5;
        const aspect = Math.max(this.renderer.pixelWidth / Math.max(this.renderer.pixelHeight, 1), 1e-6);
        const halfFovTangent = Math.tan(this.camera.getFovyRadians() * 0.5);
        const distance = Math.max(height / (2 * halfFovTangent), width / (2 * halfFovTangent * aspect)) * FIT_MARGIN;

        // Keep the fitted ground inside the clipping range, with 10% depth margin for large or narrow-view fits.
        const far = Math.max(500_000, distance * 1.1);
        this.camera.resetCamera([0, 1, 0], [centerX, centerY, 0], [centerX, centerY, distance], far);
        this.camera.resize(this.renderer.pixelWidth, this.renderer.pixelHeight);
    }

    /**
     * Renders one flat map frame.
     *
     * The method prepares visible layers, renders 3D building geometry into the
     * shared SSAO buffers, renders non-3D layers to the main target, and then
     * optionally performs one picking pass.
     *
     * @returns Nothing. GPU commands are submitted through the renderer.
     * @throws Propagates renderer or layer errors to the caller's frame guard.
     * @example
     * flatPath.renderFrame();
     */
    renderFrame(pickOnly = false): void {
        const pendingPick = this.picking.consumePendingPick();
        if (!pickOnly) this.renderScene();

        let pickReadbackSlot: number | null = null;
        if (pendingPick) {
            this.picking.renderPickIfNeeded(pendingPick, this.camera, () => {
                const pass = this.renderer.beginPickingRenderPass();
                pendingPick.layer.renderPickingPass(this.camera, pass);
                pass.end();
            });
            pickReadbackSlot = this.picking.enqueuePickingReadback(pendingPick);
        }

        this.renderer.finish();
        this.picking.resolvePickingReadback(pendingPick, pickReadbackSlot);
    }

    /** Renders the visible scene, independently of the offscreen picking image. */
    private renderScene(): void {
        this.renderer.start();
        const visible3DLayers = this.layerManager.layers.filter(
            (layer): layer is Triangles3DLayer => !layer.layerRenderInfo.isSkip && layer instanceof Triangles3DLayer
        );
        let overlayLayers: readonly Layer[] = [];
        if (this.getOverlayLayers) {
            const eye = this.camera.getEye();
            const lookAt = this.camera.getLookAt();
            const viewDist = Math.hypot(eye[0] - lookAt[0], eye[1] - lookAt[1], eye[2] - lookAt[2]);
            const cssHeight = Math.max(1, this.renderer.pixelHeight / Math.max(1, this.renderer.devicePixelRatio));
            const unitsPerCssPx = (2 * Math.max(viewDist, 1) * Math.tan(this.camera.getFovyRadians() * 0.5)) / cssHeight;
            overlayLayers = this.getOverlayLayers(Math.max(2.5 * unitsPerCssPx, 1));
        }

        this.layerManager.layers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip) {
                layer.prepareRender(this.camera);
            }
        });
        overlayLayers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.prepareRender(this.camera);
            }
        });
        if (visible3DLayers.length > 0) {
            const geometryPassEncoder = PipelineBuildingSSAO.beginSharedGeometryPass(this.renderer);
            visible3DLayers.forEach((layer) => {
                layer.renderSceneGeometry(this.camera, geometryPassEncoder);
            });
            geometryPassEncoder.end();
        }
        const mainPassEncoder = this.renderer.beginMainRenderPass();
        this.layerManager.layers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.renderPass(this.camera, mainPassEncoder);
            }
        });
        overlayLayers.forEach((layer) => {
            if (!layer.layerRenderInfo.isSkip && !(layer instanceof Triangles3DLayer)) {
                layer.renderPass(this.camera, mainPassEncoder);
            }
        });
        if (visible3DLayers.length > 0) {
            PipelineBuildingSSAO.compositeSharedPass(this.renderer, mainPassEncoder);
        }
        mainPassEncoder.end();
    }
}
