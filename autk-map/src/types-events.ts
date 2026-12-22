/**
 * @module AutkMapEvents
 * Typed event definitions for `@urban-toolkit/autk-map` interaction and picking signals.
 *
 * This module defines the event names, payload shapes, and event-bus record
 * used by the map's public interaction API. It covers pointer-driven picking
 * notifications and the mouse state values used by event controllers to track
 * drag lifecycle.
 */

/**
 * Event names emitted by the map interaction bus.
 */
export enum MapEvent {
  /** Selection after the configured picking gesture on the active pick layer, or empty when the layer menu clears it. */
  CLICK = 'click',
  /** One hovered session feature ID, the tiles a pick would take on a tile layer, or an empty selection when hover clears. */
  HOVER = 'hover',
  /** Named selection group added, switched, removed, or edited (places/flows/name/color). */
  NAMED_SELECTION = 'namedSelection',
  /** Camera navigation lifecycle (`start`, `move`, `end`). */
  CAMERA = 'camera',
  /** Layer visibility changed via `updateRenderInfo(..., { isSkip })`. */
  LAYER_VISIBILITY = 'layerVisibility',
  /** The active thematic field or color scale changed on a layer. */
  STYLE_CHANGE = 'styleChange',
}

/** Lifecycle phase of a camera navigation gesture. */
export type CameraPhase = 'start' | 'move' | 'end';

/** Pointer gestures that can pick a map feature. */
export type MapPickGesture = 'click' | 'double-click';

/**
 * Mouse interaction states tracked by map event handlers.
 */
export enum MouseStatus {
  /** Pointer input is idle and not dragging the map. */
  IDLE = 'mouseIdle',
  /** Pointer input is actively dragging the map. */
  DRAG = 'mouseDrag',
}

import type { AutkId, CameraProjection, NamedSelection, SelectionData, StyleChange } from '@urban-toolkit/autk-core';

/**
 * Payload emitted for feature picking and hover events.
 *
 * The payload extends the shared selection data shape with the identifier of
 * the layer that produced the hit results.
 */
export interface MapEventData extends SelectionData<AutkId> {
    /** Identifier of the layer that emitted the event. */
    layerId: string;
    /**
     * Where a HOVER event came from: pointer movement or `setHover`.
     * Consumers that mirror pointer hover should ignore `api` echoes.
     */
    source?: 'pointer' | 'api';
}

/** The pick and resulting selection emitted by the active click layer. */
export interface MapClickEventData extends MapEventData {
    /** Pointer gesture when the map is configured with `pickOn: 'both'`. Absent when the layer menu clears a selection. */
    gesture?: MapPickGesture;
    /** Session feature ID hit by that gesture, or the number of the tile under it on a tile layer. `null` means it hit none. */
    hit?: AutkId | null;
}

/**
 * Payload emitted when named selection groups or their contents change on the map.
 */
export interface NamedSelectionEventData {
    /** Currently active named selection, or `null` when none is active. */
    active: NamedSelection | null;
    /** All named selections currently registered on the map. */
    selections: readonly NamedSelection[];
    /** Selection that triggered the event, or `null` when only the active selection changed. */
    changed: NamedSelection | null;
}

/**
 * Payload emitted for camera navigation events (`start`, `move`, `end`).
 */
export interface CameraEventData {
    /** World-space camera eye position `[x, y, z]`. */
    eye: [number, number, number];
    /** World-space camera look-at target `[x, y, z]`. */
    lookAt: [number, number, number];
    /** World-space camera up vector `[x, y, z]`. */
    up: [number, number, number];
    /** Active camera projection mode. */
    projection: CameraProjection;
    /** Gesture lifecycle phase (`'start'`, `'move'`, or `'end'`). */
    phase: CameraPhase;
    /**
     * Whether the change came from user pointer input or a programmatic camera API call (`setView`, `fitBounds`, `resetCamera`).
     * Consumers synchronizing multiple maps should ignore `'api'` events to avoid echo loops.
     */
    source: 'pointer' | 'api';
}

/**
 * Payload emitted when a layer's visibility (`isSkip`) changes.
 */
export interface LayerVisibilityEventData {
    /** Identifier of the layer whose visibility changed. */
    layerId: string;
    /** `true` when the layer is now visible (`!isSkip`), `false` when hidden. */
    visible: boolean;
}

/**
 * Typed event-bus payload map for `MapEvent` listeners.
 */
export interface MapEventRecord extends Record<string, unknown> {
    [MapEvent.CLICK]: MapClickEventData;
    [MapEvent.HOVER]: MapEventData;
    [MapEvent.NAMED_SELECTION]: NamedSelectionEventData;
    [MapEvent.CAMERA]: CameraEventData;
    [MapEvent.STYLE_CHANGE]: { layerId: string; changes: StyleChange };
    [MapEvent.LAYER_VISIBILITY]: LayerVisibilityEventData;
}
