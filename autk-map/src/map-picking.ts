/**
 * @module map-picking
 * Shared picking coordination for map render paths.
 *
 * This module centralizes picking state consumption, GPU readback scheduling,
 * and map-event emission so flat and terrain render paths resolve selections in
 * the same way.
 */

import { EventEmitter, type Camera, type AutkId } from '@urban-toolkit/autk-core';

import { Layer } from './layer';
import { LayerManager } from './layer-manager';
import { SpriteLayer } from './layer-sprite';
import { TileLayer } from './layer-tiles';
import { VectorLayer } from './layer-vector';
import { Renderer } from './renderer';
import type { TileIndex } from './tile-index';
import { tileToNumber } from './tile-set';
import { MapEvent } from './types-events';
import type { MapClickEventData, MapEventRecord, MapPickGesture } from './types-events';

/** Layer families that can toggle highlighted feature ids after picking. */
export type PickableLayer = VectorLayer | SpriteLayer;

export function featureIdsForComponents(layer: PickableLayer, components: readonly number[]): AutkId[] {
    const ids = new Set<AutkId>();
    for (const component of components) {
        const id = layer.components[component]?.autkId;
        if (id !== undefined) ids.add(id);
    }
    return [...ids];
}

/**
 * Pending picking request captured from the active layer.
 *
 * Coordinates are stored in canvas pixel space and are consumed once per frame.
 */
export type PendingPick = {
    /** Original active layer that requested picking. */
    layer: Layer;
    /** Layer instance that supports highlight toggling. */
    pickableLayer: PickableLayer;
    /** X coordinate to read from the picking texture. */
    x: number;
    /** Y coordinate to read from the picking texture. */
    y: number;
    /** Pointer gesture associated with a click or double-click readback. */
    gesture?: MapPickGesture;
    /** Hover samples report a hit without touching selection state. */
    onHover?: (id: number | null) => void;
};

/**
 * Pending pick or hover sample of a tile layer.
 *
 * Tiles need no picking texture: the layer knows which ones the frame drew, so
 * the request is answered on the CPU once that frame is ready.
 */
export type PendingTilePick = {
    /** Tile layer that takes the pick. */
    layer: TileLayer;
    /** X coordinate in canvas CSS pixels. */
    x: number;
    /** Y coordinate in canvas CSS pixels. */
    y: number;
    /** Pointer gesture of the pick, when the map reports it. */
    gesture?: MapPickGesture;
    /** Hover samples report the tile without touching selection state. */
    onHover?: (tile: TileIndex | null) => void;
};

/**
 * Coordinates picking readback and selection event emission.
 *
 * Render paths own the actual picking draw pass, while this controller owns the
 * common state transition from requested pick to emitted selection.
 */
export class MapPickingController {
    private destroyed = false;
    private hoverRequest: PendingPick | PendingTilePick | null = null;
    private tilePick: PendingTilePick | null = null;
    private hoverInFlight = false;
    private cachedPick?: {
        layer: Layer;
        texture: GPUTexture;
        passVersion: number;
        geometryRevision: number;
        defaultWidths: Layer['layerRenderInfo']['polylinesWidthByComponent'];
        terrain: object | undefined;
        view: number[];
    };

    /** Marks the controller destroyed and releases any cached picking state. */
    destroy(): void {
        this.destroyed = true;
        this.hoverRequest = this.tilePick = null;
        this.hoverInFlight = false;
        this.cachedPick = undefined;
    }

    queueHover(request: PendingPick | null): void;
    queueHover(request: PendingTilePick): void;
    queueHover(request: PendingPick | PendingTilePick | null): void {
        if (this.destroyed) return;
        this.hoverRequest = request;
        if (request && !this.hoverInFlight) this.requestRender();
    }

    /** Releases the cached layer or terrain after removal or reconfiguration. */
    invalidatePickCache(): void { this.cachedPick = undefined; }

    /** Reuses the single picking target while its layer, projection, and visibility are unchanged. */
    renderPickIfNeeded(pick: PendingPick, camera: Camera, draw: () => void, terrain?: object, terrainView: readonly number[] = []): void {
        const { layer } = pick;
        const texture = this.renderer.pickingTexture;
        const geometryRevision = layer.pickingRevision;
        const { pointSize, polylinesWidth, polylinesWidthByComponent: defaultWidths } = layer.layerRenderInfo;
        const view = [...camera.getModelViewMatrix(), ...camera.getProjectionMatrix(), pointSize ?? 0, polylinesWidth ?? 0, ...terrainView];
        const cached = this.cachedPick;
        if (cached && cached.layer === layer && cached.texture === texture && cached.passVersion === this.renderer.pickingPassVersion
            && cached.geometryRevision === geometryRevision && cached.defaultWidths === defaultWidths && cached.terrain === terrain
            && cached.view.length === view.length && view.every((value, index) => cached.view[index] === value)) return;

        draw();
        this.cachedPick = { layer, texture, passVersion: this.renderer.pickingPassVersion, geometryRevision, defaultWidths, terrain, view };
    }
    /**
     * Creates a picking controller bound to a renderer and event bus.
     *
     * @param renderer Renderer that owns picking textures and readback buffers.
     * @param layerManager Ordered layer source used to find the active picking layer.
     * @param mapEvents Event bus used to emit selection updates.
     * @throws Never throws.
     * @example
     * const picking = new MapPickingController(renderer, layerManager, events);
     */
    constructor(
        /** Renderer used to reserve and read picking buffers. */
        private readonly renderer: Renderer,
        /** Layer manager used to locate the currently pick-enabled layer. */
        private readonly layerManager: LayerManager,
        /** Event emitter notified when picking resolves a selection. */
        private readonly mapEvents: EventEmitter<MapEventRecord>,
        private readonly requestRender: () => void = () => {},
        private readonly resolveHitGroup: (layer: PickableLayer, component: number) => number[] =
            (_layer, component) => [component],
    ) {}

    /**
     * Consumes one pending picking request from the active pick-enabled layer.
     *
     * Unsupported layer types have their highlight state cleared and do not
     * produce a pending pick. Neither do tile layers, whose picks need no
     * picking pass: they wait for {@link resolveTilePick}.
     *
     * @returns Pending pick data, or `null` when there is no valid request.
     * @throws Never throws.
     * @example
     * const pending = picking.consumePendingPick();
     * if (pending) renderPickingPass(pending);
     */
    consumePendingPick(): PendingPick | null {
        const activeClickLayer = this.layerManager.layers.find((layer) => layer.layerRenderInfo.isClick) ?? null;
        if (!activeClickLayer || activeClickLayer.layerRenderInfo.isSkip || !activeClickLayer.layerRenderInfo.pickedComps) {
            if (this.hoverInFlight) return null;
            const hover = this.hoverRequest;
            this.hoverRequest = null;
            if (!hover || !isTilePick(hover)) return hover;
            this.tilePick = hover;
            return null;
        }

        if (this.hoverRequest && !this.hoverInFlight) this.requestRender();
        const [x, y] = activeClickLayer.layerRenderInfo.pickedComps;
        const gesture = activeClickLayer.layerRenderInfo.pickGesture;
        activeClickLayer.layerRenderInfo.pickedComps = undefined;
        activeClickLayer.layerRenderInfo.pickGesture = undefined;

        if (activeClickLayer instanceof TileLayer) {
            this.tilePick = { layer: activeClickLayer, x, y, gesture };
            return null;
        }
        if (!(activeClickLayer instanceof VectorLayer) && !(activeClickLayer instanceof SpriteLayer)) {
            activeClickLayer.setSelection([]);
            return null;
        }

        return { layer: activeClickLayer, pickableLayer: activeClickLayer, x, y, gesture };
    }

    /**
     * Schedules readback of the selected pixel for a rendered picking pass.
     *
     * @param pendingPick Pending pick whose coordinates should be read.
     * @returns Reserved readback slot, or `null` when all slots are busy.
     * @throws Never throws.
     * @example
     * const slot = picking.enqueuePickingReadback(pendingPick);
     */
    enqueuePickingReadback(pendingPick: PendingPick): number | null {
        const pickReadbackSlot = this.renderer.reservePickingReadbackSlot(1);
        if (pickReadbackSlot === null) {
            if (pendingPick.onHover) this.hoverRequest ??= pendingPick;
            else console.warn('Picking readback buffers are still busy; skipping this picking frame.');
            return null;
        }

        this.renderer.enqueuePickingReadback(pickReadbackSlot, 0, pendingPick.x, pendingPick.y);
        return pickReadbackSlot;
    }

    /**
     * Resolves a completed picking readback and emits the selection event.
     *
     * The selected object id toggles highlight state on pickable layers. A
     * negative or missing id clears the active layer selection.
     *
     * @param pendingPick Pending pick that produced the readback request.
     * @param pickReadbackSlot Slot returned by `enqueuePickingReadback`.
     * @returns Nothing. Selection updates are emitted asynchronously.
     * @throws Never throws synchronously. Readback promise failures are owned by the renderer.
     * @example
     * picking.resolvePickingReadback(pendingPick, slot);
     */
    resolvePickingReadback(pendingPick: PendingPick | null, pickReadbackSlot: number | null): void {
        if (this.destroyed || pickReadbackSlot === null || !pendingPick) {
            return;
        }

        const revision = pendingPick.layer.pickingRevision;
        if (pendingPick.onHover) this.hoverInFlight = true;
        this.renderer.readPickingResults(pickReadbackSlot, 1).then((ids) => {
            if (this.destroyed) return;
            const id = ids[0] ?? -1;
            const { layer, pickableLayer, onHover } = pendingPick;
            if (this.layerManager.searchByLayerId(layer.layerInfo.id) !== layer || layer.pickingRevision !== revision) return;
            if (onHover) {
                onHover(id >= 0 ? id : null);
                return;
            }

            // A raw mesh without a feature mapping only supports component operations.
            if (pickableLayer.components[0]?.autkId === undefined) return;
            if (id >= 0) pickableLayer.toggleHighlightedIds(this.resolveHitGroup(pickableLayer, id));
            else layer.setSelection([]);
            const payload: MapClickEventData = { selection: featureIdsForComponents(pickableLayer, pickableLayer.highlightedIds), layerId: layer.layerInfo.id };
            if (pendingPick.gesture) {
                payload.gesture = pendingPick.gesture;
                payload.hit = id >= 0 ? featureIdsForComponents(pickableLayer, [id])[0] ?? null : null;
            }
            this.mapEvents.emit(MapEvent.CLICK, payload);
        }).catch(() => {
            // Readback buffer may be destroyed mid-mapAsync during teardown or resize.
        }).finally(() => {
            if (pendingPick.onHover) this.hoverInFlight = false;
            if (!this.destroyed && this.hoverRequest && !this.hoverInFlight) this.requestRender();
        });
    }

    /**
     * Resolves the pick or hover sample of a tile layer that this frame consumed, and emits the selection event.
     *
     * A pick selects every tile of the layer's `pickZoom` inside the tile the
     * frame drew there, or drops them when they are all selected. A pick
     * outside the tiles clears the selection. One that would select too many
     * tiles changes nothing, and is only reported when the map reports the
     * gesture and hit of each pick.
     *
     * @param camera Camera the frame was drawn with.
     * @returns Nothing. Like a readback, it answers after the frame, so an error in a listener stays out of the render loop.
     * @throws Never throws.
     * @example
     * picking.consumePendingPick();
     * // ...draw the frame, then:
     * picking.resolveTilePick(camera);
     */
    resolveTilePick(camera: Camera): void {
        const pick = this.tilePick;
        this.tilePick = null;
        if (this.destroyed || !pick) return;
        const { layer, gesture, onHover } = pick;
        const at = layer.pickAt(camera, pick.x, pick.y);
        queueMicrotask(() => {
            if (this.destroyed || this.layerManager.searchByLayerId(layer.layerInfo.id) !== layer) return;
            if (onHover) {
                onHover(at?.tile ?? null);
                return;
            }

            if (!at) layer.setSelection([]);
            else if (!layer.toggleTile(at.tile) && !gesture) return;
            const payload: MapClickEventData = { selection: layer.highlightedIds, layerId: layer.layerInfo.id };
            if (gesture) {
                payload.gesture = gesture;
                payload.hit = at ? tileToNumber(at.hit) : null;
            }
            this.mapEvents.emit(MapEvent.CLICK, payload);
        });
    }
}

function isTilePick(pick: PendingPick | PendingTilePick): pick is PendingTilePick {
    return pick.layer instanceof TileLayer;
}
