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
  /** Selection after a double-click on the active pick layer, or empty when the layer menu clears it. */
  CLICK = 'click',
  /** One hovered feature index, the tiles a pick would take on a tile layer, or an empty selection when hover clears. */
  HOVER = 'hover',
  /** Named selection group added, switched, removed, or edited (places/flows/name/color). */
  NAMED_SELECTION = 'namedSelection',
}

/**
 * Mouse interaction states tracked by map event handlers.
 */
export enum MouseStatus {
  /** Pointer input is idle and not dragging the map. */
  IDLE = 'mouseIdle',
  /** Pointer input is actively dragging the map. */
  DRAG = 'mouseDrag',
}

import type { NamedSelection, SelectionData } from '@urban-toolkit/autk-core';

/**
 * Payload emitted for feature picking and hover events.
 *
 * The payload extends the shared selection data shape with the identifier of
 * the layer that produced the hit results.
 */
export interface MapEventData extends SelectionData {
    /** Identifier of the layer that emitted the event. */
    layerId: string;
    /**
     * Where a HOVER event came from: pointer movement or `setHover`.
     * Consumers that mirror pointer hover should ignore `api` echoes.
     */
    source?: 'pointer' | 'api';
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
 * Typed event-bus payload map for `MapEvent` listeners.
 */
export interface MapEventRecord extends Record<string, unknown> {
    [MapEvent.CLICK]: MapEventData;
    [MapEvent.HOVER]: MapEventData;
    [MapEvent.NAMED_SELECTION]: NamedSelectionEventData;
}
