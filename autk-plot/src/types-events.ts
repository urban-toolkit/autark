import type { AutkId, SelectionData, StyleChange } from '@urban-toolkit/autk-core';

import type { AutkDatum } from './types-plot';
import type { SelectionShares } from './types-provenance';

/**
 * Interaction events emitted by plot instances.
 *
 * Each event carries a payload with `selection`, where values are source
 * feature ids represented by currently selected marks.
 */
export enum PlotEvent {
    /**
     * Emitted after click-based selection updates.
     */
    CLICK = 'click',
    /** Emitted when the mouse enters or leaves a mark. */
    HOVER = 'hover',
    /**
     * Emitted after 2D rectangular brush interactions.
     */
    BRUSH = 'brush',
    /**
     * Emitted after vertical brush interactions.
     */
    BRUSH_Y = 'brushY',
    /**
     * Emitted after horizontal brush interactions.
     */
    BRUSH_X = 'brushX',
    /** A chart interaction changed its visual encoding. */
    STYLE_CHANGE = 'styleChange'
}

/** Lifecycle phase of a brush interaction (`'start'`, `'brush'`, or `'end'`). */
export type BrushPhase = 'start' | 'brush' | 'end';

/** Origin of a plot interaction event (`'pointer'` for user input, `'api'` for programmatic moves). */
export type PlotEventSource = 'pointer' | 'api';

/**
 * Payload emitted by all plot interaction events.
 *
 * Extends the shared `SelectionData` shape from `autk-core`, so consumers that
 * only read `selection` (e.g. `AutkMap`) keep working.
 */
export type PlotEventData<Id extends number = AutkId> = SelectionData<Id> & {
    /**
     * Selected series and/or coverage of each selected feature, keyed by source
     * feature ID. A receiving plot can restrict matches to selected series
     * and draw partial marks when coverage is available.
     */
    shares?: SelectionShares;
    /** Present on brush events; `null` means the emitting brush was cleared. */
    extent?: BrushExtent | null;
    /** Lifecycle phase on brush events (`'start'`, `'brush'`, or `'end'`). */
    phase?: BrushPhase;
    /** Whether the interaction came from pointer input (`'pointer'`) or a programmatic call (`'api'`). */
    source?: PlotEventSource;
};

/** A click carries the row it hit, including when the click deselects that row. */
export type PlotClickEventData<Id extends number = AutkId> = PlotEventData<Id> & { datum?: AutkDatum };

/** The data interval or ordered keys covered on one axis. */
export type BrushAxisExtent =
    | {
        kind: 'numeric';
        /** Selected interval in data units. */
        domain: [number, number];
    }
    | { kind: 'categorical'; keys: string[] };

/** Bounds of the brush that emitted an event, separate from the combined selection. */
export type BrushExtent = {
    /** Bounds in the brush group's local SVG coordinates, on the brushed axes only. */
    pixels: Partial<Record<'x' | 'y', [number, number]>>;
    /** Bounds as fractions of the plot drawing area, for replay at another size. */
    normalized?: Partial<Record<'x' | 'y', [number, number]>>;
    /** Data bounds on axes whose scales are available. */
    data?: Partial<Record<'x' | 'y', BrushAxisExtent>>;
    /** The named dimension for brushes on their own axes (e.g. parallel coordinates). */
    dimension?: string;
};

/** Replay using the current scales. Omit pixels and normalized coordinates to opt in. */
export type DataBrushExtent = {
    data: Partial<Record<'x' | 'y', BrushAxisExtent>>;
    dimension?: string;
    pixels?: never;
    normalized?: never;
};

/** A rejected data-space brush leaves the previous rectangle and selection intact. */
export type BrushReplayResult =
    | { applied: true; clipped: boolean }
    | { applied: false; reason: 'no-scale' | 'outside' | 'disjoint' | 'invalid' };

/**
 * Event map consumed by the typed plot event emitter.
 *
 * Each plot interaction event resolves to a `PlotEventData` payload.
 */
export type PlotEventRecord<Id extends number = AutkId> = {
    [PlotEvent.STYLE_CHANGE]: PlotEventData<Id> & {
        changes: StyleChange;
        /** The activated axis and input method, including on a toggle off. */
        dimension?: string;
        input?: 'pointer' | 'keyboard';
    };
    [PlotEvent.CLICK]: PlotClickEventData<Id>;
    [PlotEvent.HOVER]: PlotHoverEventData<Id>;
} & Record<PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y, PlotEventData<Id> & { extent: BrushExtent | null }>;

/** Hovered source IDs and rendered mark data; an empty selection and `null` clear hover. */
export type PlotHoverEventData<Id extends number = AutkId> = SelectionData<Id> & {
    datum: AutkDatum | null;
    source?: PlotEventSource;
};
