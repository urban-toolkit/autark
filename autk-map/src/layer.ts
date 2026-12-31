/**
 * @module Layer
 * Base abstractions for map-layer lifecycle and rendering.
 *
 * This module defines the abstract `Layer` class used by the map renderer to
 * manage heterogeneous layer implementations through a common interface. It
 * centralizes shared layer metadata, mutable render-state tracking, dirty-flag
 * handling, and the lifecycle hooks subclasses implement for pipeline creation,
 * rendering, picking, highlighting, and cleanup.
 */

import { Camera } from '@urban-toolkit/autk-core';
import { LayerInfo, LayerRenderInfo, DEFAULT_POINT_SIZE, DEFAULT_LINE_WIDTH } from './types-layers';
import { Renderer } from './renderer';

/**
 * Base class for map layers.
 *
 * `Layer` provides the shared metadata and lifecycle surface used by the layer
 * manager and renderer to work with different layer implementations in a
 * uniform way.
 *
 * Subclasses are responsible for creating GPU resources, executing render
 * passes, and optionally supporting picking and highlighting. The base class
 * also tracks whether layer data or render-state changes require GPU-side
 * synchronization before the next draw.
 */
export abstract class Layer {
    /** Static layer identity and ordering metadata. */
    protected _layerInfo: LayerInfo;
    /** Mutable rendering state used by pipeline uniforms and interaction flags. */
    protected _layerRenderInfo: LayerRenderInfo;
    /** Indicates that render-state uniforms must be refreshed on the GPU. */
    protected _renderInfoIsDirty = false;
    /** Indicates that geometry/data buffers must be refreshed on the GPU. */
    protected _dataIsDirty = false;
    private _pickingRevision = 0;

    /** Changes when geometry, visibility, or picking configuration changes. */
    get pickingRevision(): number { return this._pickingRevision; }

    protected invalidatePicking(): void { this._pickingRevision++; }
    /** Callback run whenever the layer marks its data or render state dirty. */
    private _onChange: (() => void) | null = null;

    /**
     * Creates a base layer instance.
     *
     * @param layerInfo Layer identity and z-order metadata.
     * @param layerRenderInfo Initial render configuration.
     * @throws Never throws.
     */
    constructor(layerInfo: LayerInfo, layerRenderInfo: LayerRenderInfo) {
        this._layerInfo = layerInfo;
        this._layerRenderInfo = { ...layerRenderInfo };
        delete this._layerRenderInfo.pointSize;
        delete this._layerRenderInfo.buildingHeightScale;
        delete this._layerRenderInfo.polylinesWidth;
        if (layerInfo.typeLayer === 'points') { this._layerRenderInfo.pointSize = DEFAULT_POINT_SIZE; }
        if (layerInfo.typeLayer === 'polylines') { this._layerRenderInfo.polylinesWidth = DEFAULT_LINE_WIDTH; }
        this.updateLayerRenderInfo(layerRenderInfo);
    }

    /**
     * Indicates whether this layer supports picking interactions.
     *
     * Subclasses override this when they implement a picking pass and expose
     * stable component ids that can be resolved back to features.
     *
     * @returns `true` when picking is supported for this layer.
     */
    get supportsPicking(): boolean { return false; }

    /**
     * Indicates whether this layer supports feature highlighting.
     *
     * Highlight support is used together with picking and explicit highlight
     * updates to control per-feature emphasis during rendering.
     *
     * @returns `true` when highlight state can be updated for this layer.
     */
    get supportsHighlight(): boolean { return false; }

    /** Whether an interaction change would clear a selection. */
    get hasSelection(): boolean { return false; }

    /** Whether scalar/thematic coloring and its legend apply to the current payload. */
    get supportsColorMap(): boolean { return true; }

    /** @internal */
    get lensId(): string | undefined {
        return this.layerRenderInfo.lensId ?? (this.layerRenderInfo.isLens ? 'default' : undefined);
    }

    /** @internal Whole buildings use their own vertex visibility mask. */
    get maskId(): string | undefined {
        return this.layerRenderInfo.lensMode === 'feature' ? undefined : this.lensId;
    }

    /** @internal */
    lensChanged(): void { this.invalidatePicking(); }

    /** @internal Flat layers resolve lens hits on the ground. Buildings resolve them in their picking pass. */
    get usesGroundLens(): boolean { return true; }

    /**
     * Layer identity and ordering metadata.
     *
     * @returns The current layer metadata object.
     */
    get layerInfo(): LayerInfo { return this._layerInfo; }

    /**
     * Current render configuration and interaction flags.
     *
     * @returns The current mutable render-state object for this layer.
     */
    get layerRenderInfo(): LayerRenderInfo { return this._layerRenderInfo; }

    /**
     * Updates layer metadata and marks geometry-dependent resources dirty.
     *
     * @param info Partial metadata patch to merge into `layerInfo`.
     * @returns Marks layer data as stale for the next render cycle.
     * @throws Never throws.
     */
    updateLayerInfo(info: Partial<LayerInfo>): void {
        this._layerInfo = { ...this._layerInfo, ...info };
        this.makeLayerDataDirty();
    }

    /**
     * Updates render metadata and marks render uniforms dirty.
     *
     * @param info Partial render-state patch to merge into `layerRenderInfo`.
     * @returns Marks render-state uniforms as stale for the next render cycle.
     * @throws For contradictory or unsupported lens settings.
     */
    updateLayerRenderInfo(info: Partial<LayerRenderInfo>): void {
        const canPick = this.supportsPicking && this.supportsHighlight;
        const nextInfo: Partial<LayerRenderInfo> = { ...info };
        if (!this.supportsColorMap) nextInfo.isColorMap = false;
        if (nextInfo.lensId != null && (!nextInfo.lensId.trim() || nextInfo.isLens !== undefined))
            throw new Error('Specify one lens by name or use isLens.');
        if (nextInfo.lensId !== undefined) nextInfo.isLens = false;
        else if (nextInfo.isLens !== undefined) nextInfo.lensId = null;
        if (nextInfo.lensMode !== undefined && !['clip','feature'].includes(nextInfo.lensMode))
            throw new Error('Choose clip or feature mode for buildings.');
        if (nextInfo.lensCriterion !== undefined && !['centroid','contains','intersects'].includes(nextInfo.lensCriterion))
            throw new Error('Unknown building footprint criterion.');
        if (this.usesGroundLens && nextInfo.lensMode === 'feature') throw new Error('Feature mode requires buildings.');
        if (!this.usesGroundLens && nextInfo.lensId && !(nextInfo.lensMode ?? this.layerRenderInfo.lensMode))
            throw new Error('Choose clip or feature mode for buildings.');
        if (nextInfo.isLens && !this.usesGroundLens && !(nextInfo.lensMode ?? this.layerRenderInfo.lensMode)) {
            console.warn(`Layer '${this._layerInfo.id}': buildings cannot be drawn in a lens without lensMode.`);
            nextInfo.isLens = false;
        }

        for (const key of ['pointSize', 'polylinesWidth', 'buildingHeightScale'] as const) {
            if (!(key in nextInfo)) { continue; }
            const value = nextInfo[key];
            if (typeof value !== 'number' || !Number.isFinite(Math.fround(value)) || Math.fround(value) <= 0) {
                console.warn(`Layer '${this._layerInfo.id}': ${key} must be a finite positive float32 number.`);
                delete nextInfo[key];
            }
        }

        // Keep picking state coherent with layer capabilities.
        if ('isClick' in nextInfo && nextInfo.isClick === true && !canPick) {
            nextInfo.isClick = false;
            nextInfo.pickedComps = undefined;
        }
        if ('pickedComps' in nextInfo && !('pickGesture' in nextInfo)) nextInfo.pickGesture = undefined;

        const previous = this._layerRenderInfo;
        if (nextInfo.isSkip !== undefined && nextInfo.isSkip !== previous.isSkip) {
            nextInfo.pickedComps = undefined;
            nextInfo.pickGesture = undefined;
        }
        const updated = { ...previous, ...nextInfo };
        this._layerRenderInfo = updated;
        if (previous.isLens !== updated.isLens || previous.lensId !== updated.lensId ||
            previous.lensMode !== updated.lensMode || previous.lensCriterion !== updated.lensCriterion) this.lensChanged();
        if (previous.isSkip !== updated.isSkip || previous.isClick !== updated.isClick
            || previous.isHover !== updated.isHover || previous.pointSize !== updated.pointSize
            || previous.buildingHeightScale !== updated.buildingHeightScale
            || previous.polylinesWidth !== updated.polylinesWidth
            || previous.polylinesWidthByComponent !== updated.polylinesWidthByComponent) {
            this.invalidatePicking();
        }
        if (Object.keys(nextInfo).every(key => key === 'buildingHeightScale')) this.notifyChange();
        else this.makeLayerRenderInfoDirty();
    }

    /**
     * Registers the callback run whenever this layer marks itself dirty.
     *
     * `AutkMap` uses it to schedule a frame in on-demand mode. Pass `null` to
     * remove the callback.
     *
     * @param listener Callback run after each dirty mark, or `null`.
     * @returns Nothing.
     * @throws Never throws.
     */
    setChangeListener(listener: (() => void) | null): void { this._onChange = listener; }

    /**
     * Marks layer data buffers as stale for the next render pass.
     *
     * @returns Causes subclasses to refresh geometry-dependent GPU resources.
     * @throws Never throws.
     */
    makeLayerDataDirty(): void {
        this._dataIsDirty = true;
        this.invalidatePicking();
        this.notifyChange();
    }

    /**
     * Marks render uniforms and render-state as stale for the next render pass.
     *
     * @returns Causes subclasses to refresh GPU-side render-state.
     * @throws Never throws.
     */
    makeLayerRenderInfoDirty(): void {
        this._renderInfoIsDirty = true;
        this.notifyChange();
    }

    /** Schedules a frame for changes tracked by a subclass. */
    protected notifyChange(): void {
        this._onChange?.();
    }

    /**
     * Initializes GPU resources and pipeline objects for this layer.
     *
     * This is called once the renderer is available and should allocate any
     * pipeline state, buffers, bind groups, or other GPU resources required by
     * the concrete layer implementation.
     *
     * @param renderer Active renderer instance.
     * @returns Initializes the layer so it can participate in subsequent render
     * passes.
     */
    abstract createPipeline(renderer: Renderer): void;

    /**
     * Executes the regular render pass for this layer.
     *
     * Implementations should encode draw commands for the main shared render
     * pass using the current camera state and any synchronized layer resources.
     *
     * @param camera Active camera used to compute view/projection transforms.
     * @param passEncoder Render-pass encoder for the active main pass.
     * @returns Encodes this layer's draw commands into the provided render pass.
     */
    abstract renderPass(camera: Camera, passEncoder: GPURenderPassEncoder): void;

    /**
     * Runs any offscreen or prepass work required before the shared main pass.
     *
     * Subclasses can override this to perform preparation steps that must occur
     * before `renderPass`, such as updating intermediate render targets or other
     * camera-dependent precomputations.
     *
     * @param _camera Active camera used to compute view/projection transforms.
     * @param _viewport Optional target dimensions in device pixels for offscreen rendering.
     * @returns Performs any layer-specific pre-render work. The base
     * implementation does nothing.
     */
    prepareRender(_camera: Camera, _viewport?: readonly [number, number]): void {}

    /**
     * Executes the picking render pass.
     *
     * Layers that support picking can override this to render feature or
     * component ids into an offscreen target for hit-testing. The base
     * implementation is a no-op.
     *
     * @param _camera Active camera used to compute view/projection transforms.
     * @param _viewport Optional target dimensions in device pixels for offscreen rendering.
     * @returns Renders picking data when supported. Otherwise does nothing.
     */
    renderPickingPass(_camera: Camera, _passEncoder?: GPURenderPassEncoder): void {}

    /**
     * Replaces the highlighted feature selection.
     *
     * Layers that support highlighting should interpret the provided component
     * ids according to their own feature-to-component mapping. The base
     * implementation is a no-op.
     *
     * @param _ids Component ids to highlight.
     * @returns Updates highlight state when supported. Otherwise does nothing.
     */
    setSelection(_ids: number[]): void {}

    /**
     * Applies a skip mask to the provided component ids.
     *
     * Layers can override this to suppress rendering for selected components.
     * The base implementation is a no-op.
     *
     * @param _ids Component ids to skip during rendering.
     * @returns Updates the layer's skip mask when supported. Otherwise does
     * nothing.
     */
    setSkipped(_ids: number[]): void {}

    /**
     * Releases resources owned by this layer.
     *
     * @returns Releases any layer-owned resources. The base implementation does nothing.
     * @throws Never throws.
     */
    destroy(): void {}
}
