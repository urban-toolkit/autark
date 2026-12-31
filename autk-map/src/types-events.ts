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
  /** The lens was dragged (`start`, `move`, `end`), or set or taken away through `setLens` (`end`). */
  LENS = 'lens',
  LENS_CHANGE = 'lensChange',
}

/** Lifecycle phase of a camera navigation gesture, or of a drag of the lens. */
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

import type { MapBounds } from './api';
import type { TileIndex } from './tile-index';
import type { TileSelection } from './tile-set';
import type { AutkId, CameraProjection, NamedSelection, SelectionData, StyleChange } from '@urban-toolkit/autk-core';

/** Input to setSelection and setHover. An empty array clears either kind. */
export type MapSelectionInput = readonly AutkId[] | readonly TileIndex[] | TileSelection;

interface FeaturePick extends SelectionData<AutkId> {
    kind: 'feature';
    layerId: string;
}

interface TilePickData {
    kind: 'tile';
    layerId: string;
    selection: TileSelection;
}

/** Hover state. Ignore API echoes when mirroring pointer interactions. */
export type MapEventData = (FeaturePick | TilePickData) & { source?: 'pointer' | 'api' };

/** Hit is the exact item under the pointer, even when a click toggles a whole block. */
export type MapClickEventData = (
    | (FeaturePick & { hit: AutkId | null })
    | (TilePickData & { hit: TileIndex | null })
) & { gesture?: MapPickGesture };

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
 * Payload emitted when the lens moves, changes its size, or is set or taken away.
 */
export interface LensEventData {
    /** Where the lens is, as `[minX, minY, maxX, maxY]` in the workspace CRS, or `null` once it is taken away. */
    bounds: MapBounds | null;
    /** Phase of the drag. A lens set through the API is at its `'end'`. */
    phase: CameraPhase;
    /** Whether a person dragged the lens or `setLens` moved it. Maps that share a lens follow `'pointer'` alone. */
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
    [MapEvent.LENS]: LensEventData;
    [MapEvent.LENS_CHANGE]: import('./lens-geometry').LensChangeEvent;
}
