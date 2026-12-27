import { indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import * as d3 from 'd3';

import type {
    GeoJsonProperties,
    Geometry,
} from 'geojson';

import type { AutkDatum } from './types-plot';
import type { PlotConfig, PlotTransformConfig } from './api';

import {
    ColorMap,
    ColorMapInterpolator,
    EventEmitter,
    valueAtPath,
} from '@urban-toolkit/autk-core';
import type { PlotEventRecord } from './types-events';

import { PlotStyle } from './plot-style';
import { PlotEvent } from './types-events';
import { PlotBaseData } from './plot-base-data';

import type { BrushProjection } from './brush-axis';
import type { DataBrushExtent, BrushReplayResult, BrushExtent, BrushPhase, PlotEventData, PlotEventSource } from './types-events';
import type { FeatureShare, MarkContribution, ProvenanceId, ProvenancePath, SelectionShares } from './types-provenance';
import { markId } from './provenance';
import { renderProvenancePathView } from './provenance/path-view';
import { othersLabelOf } from './transforms/top-k';
import { shapeBinding, transformOf } from './transforms/registry';

/**
 * Part of a rendered mark produced by the selected features (segregated view).
 */
export type SegregatedPart = {
    /** Rendered row bound to the mark. */
    datum: AutkDatum;
    /** Mark id of the rendered row. */
    mark: ProvenanceId;
    /** Contribution of the selected features to the row. */
    part: MarkContribution;
    /**
     * Fraction of the mark to fill, in `[0, 1]`: selected value over row value
     * for additive reducers, selected units over row units otherwise.
     */
    fraction: number;
};

/**
 * Plot drawn last in each host element. A plot replaced in its host stops
 * following the host size, so it never draws over the new one.
 */
const hostOwners = new WeakMap<HTMLElement, PlotBaseInteractive>();

/**
 * Interactive plot base class.
 *
 * Extends `PlotBaseData` with selection state, click/brush wiring, and mark
 * highlighting behavior shared by interactive plots.
 */
export abstract class PlotBaseInteractive extends PlotBaseData {
    /** Interaction events explicitly enabled for the plot instance. */
    protected _enabledEvents: PlotEvent[] = [];
    /** CSS property used when applying colors to marks. */
    protected _colorProperty: 'fill' | 'stroke' = 'fill';

    /** Datums corresponding to marks currently selected by local interaction. */
    private _selectedMarkDatums: Set<object> = new Set();
    /** Source feature ids derived from mark selection or provided externally. */
    private _selectedFeatureIds: Set<AutkId> = new Set();
    /** Tracks whether the current selection came from local or external input. */
    protected _selectionOrigin: 'local' | 'external' | null = null;
    /** Controls how source ids map back onto rendered marks. */
    private _selectionProjection: 'bijective' | 'aggregated' = 'bijective';
    /** Typed event emitter exposed to plot consumers. */
    private _plotEvents!: EventEmitter<PlotEventRecord>;
    /** Exact mark positions on axes that brush by value, independent of SVG path rounding. */
    protected readonly axisBrushPositions = new Map<string, (row: AutkDatum) => number | undefined>();
    /** Active brush rectangles keyed by brush host id. */
    private _activeBrushes: Map<string, [number, number, number, number]> = new Map();
    /** Cached brush behaviors used to clear visuals programmatically. */
    private _brushBehaviors: Map<string, d3.BrushBehavior<unknown>> = new Map();
    /** Suppresses brush handlers during programmatic brush clearing. */
    private _suppressBrushEvents: boolean = false;
    private _hoveredMark: HTMLElement | SVGElement | null = null;
    /** Source feature ids hovered from another view. */
    protected _hoverFeatureIds: Set<AutkId> = new Set();
    /** Whether an external hover lights whole aggregated marks instead of the hovered features' parts. */
    private _hoverWhole = false;
    /** Marks currently painted with the hover color, restored when the hover moves. */
    private _hoverPainted: Set<HTMLElement | SVGElement> = new Set();
    /** Series identity of each grouped rendered row, independent of its palette color. */
    protected _seriesByRowId?: ReadonlyMap<ProvenanceId, string>;
    private _selectionShares?: SelectionShares;
    private _hasSelectionCoverage = false;
    private _externalIdsBySeries = new Map<string, Set<AutkId>>();
    private _localGroupedRowIds = new Set<ProvenanceId>();
    /** Whether the provenance path widget was requested (`provenance.path`). */
    private _pathView: boolean = true;
    /** Whether the provenance path widget is expanded. */
    private _pathOpen: boolean = false;
    /** Observer of the host size with `width: 'auto'`. */
    private _resizeObserver: ResizeObserver | null = null;
    /** Pending `requestAnimationFrame` id queued by `_resizeObserver`. */
    private _resizeFrame = 0;
    private readonly _preserveBrushOnResize: boolean | 'data';
    private touchMode: NonNullable<PlotConfig['touchMode']>;
    /** Selection and brushes before the current touch, restored if the browser cancels it. */
    private activeTouch?: {
        key: string;
        identifier: number;
        saved: ReturnType<PlotBaseInteractive['snapshotSelection']>;
    };
    /** Brush hosts with a gesture in progress. Redraws and touch mode changes wait for them. */
    private readonly brushing = new Set<string>();
    private pendingTouchMode?: NonNullable<PlotConfig['touchMode']>;
    private pendingResize = false;
    private readonly _replaceLinkedSelectionOnClick: boolean;

    /**
     * Brush combine mode for multi-brush interactions.
     *
     * `and` requires all active brushes to contain a mark; `or` allows any
     * brush to include it.
     */
    protected _MODE: 'and' | 'or' = 'and';

    /**
     * Initializes interactive plot state on top of the shared data lifecycle.
     *
     * @param config Plot configuration including optional interaction events.
     * @throws If configured bindings are missing or invalid (delegated to `PlotBaseData`).
     */
    constructor(config: PlotConfig) {
        super(config);
        this._plotEvents = new EventEmitter();
        this._enabledEvents = config.events ?? [];
        this.touchMode = config.touchMode ?? 'legacy';
        this._preserveBrushOnResize = config.preserveBrushOnResize ?? false;
        this._replaceLinkedSelectionOnClick = config.replaceLinkedSelectionOnClick ?? false;
        this._selectionProjection = this.resolveSelectionProjection(config.transform, config.topK ? othersLabelOf(config.topK) !== null : false);
        this._pathView = config.provenance?.path === true || config.provenance?.path === 'open';
        this._pathOpen = config.provenance?.path === 'open';
        hostOwners.set(this._div, this);
    }

    /**
     * Stops following the host size, detaches host listeners, and removes the plot from its host.
     *
     * @throws Never throws.
     */
    public destroy(): void {
        if (this._resizeFrame) {
            cancelAnimationFrame(this._resizeFrame);
            this._resizeFrame = 0;
        }
        this._resizeObserver?.disconnect();
        this._resizeObserver = null;
        this.brushing.clear();
        this.activeTouch = undefined;
        this.pendingResize = false;
        this._hoveredMark = null;
        this._hoverFeatureIds.clear();
        this._hoverPainted.clear();
        d3.select(this._div)
            .on('pointerleave.autkHoverClear', null)
            .on('pointercancel.autkHoverClear', null)
            .on('pointerdown.autkTouch', null);
        if (hostOwners.get(this._div) === this) {
            hostOwners.delete(this._div);
            this._div.replaceChildren();
        }
    }

    /**
     * Redraws at the host width whenever it changes (`width: 'auto'`), at most
     * once per frame. Starts after the first successful draw, so a plot whose
     * constructor throws leaves nothing behind. Without `ResizeObserver` the
     * plot keeps its first width.
     */
    private followHostWidth(): void {
        if (!this._autoWidth || this._resizeObserver || hostOwners.get(this._div) !== this) return;
        if (typeof ResizeObserver === 'undefined') return;
        this._resizeObserver = new ResizeObserver(() => this.queueResize());
        this._resizeObserver.observe(this._div);
    }

    private queueResize(): void {
        if (this._resizeFrame) cancelAnimationFrame(this._resizeFrame);
        this._resizeFrame = requestAnimationFrame(() => {
            this._resizeFrame = 0;
            this.resizeToHost();
        });
    }

    /**
     * Redraws at the new host width and keeps the selection. Brush rectangles are
     * cleared by default or restored from relative positions or data bounds.
     * A hidden host is skipped until it shows again. During a brush gesture the redraw
     * waits for its end, since replacing the brush would lose the final event.
     */
    private resizeToHost(): void {
        if (hostOwners.get(this._div) !== this) {
            this.destroy();
            return;
        }
        if (this.brushing.size > 0) {
            this.pendingResize = true;
            return;
        }
        if (this._div.clientWidth === 0 || this.hostWidth() === this._width) return;
        const previousWidth = Math.max(1, this._width - this._margins.left - this._margins.right);
        const previousHeight = Math.max(1, this._height - this._margins.top - this._margins.bottom);
        const dataBrushes = this._preserveBrushOnResize === 'data' ? this.snapshotBrushes() : [];
        const savedBrushes = this._preserveBrushOnResize === true
            ? new Map(this._activeBrushes)
            : new Map<string, [number, number, number, number]>();
        this.clearBrushVisuals();
        this._activeBrushes.clear();
        this.draw();
        for (const { data, dimension } of dataBrushes) {
            if (!data) continue;
            const projected = this.projectBrush({ data, dimension });
            if (projected.applied) this.moveBrush({ dimension, pixels: projected.pixels }, {}, true);
        }
        if (savedBrushes.size > 0) {
            const scaleX = Math.max(1, this._width - this._margins.left - this._margins.right) / previousWidth;
            const scaleY = Math.max(1, this._height - this._margins.top - this._margins.bottom) / previousHeight;
            const plot = this;
            this._suppressBrushEvents = true;
            try {
                d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush').each(function (_d, i) {
                    const el = d3.select<SVGGElement, unknown>(this);
                    const key = el.attr('autkBrushId') || String(i);
                    const saved = savedBrushes.get(key);
                    const brush = plot._brushBehaviors.get(key);
                    if (!saved || !brush) return;
                    const [x0, y0, x1, y1] = saved;
                    const bounds: [number, number, number, number] = [x0 * scaleX, y0 * scaleY, x1 * scaleX, y1 * scaleY];
                    plot._activeBrushes.set(key, bounds);
                    const selection: d3.BrushSelection = plot._enabledEvents.includes(PlotEvent.BRUSH)
                        ? [[bounds[0], bounds[1]], [bounds[2], bounds[3]]]
                        : plot._enabledEvents.includes(PlotEvent.BRUSH_X) ? [bounds[0], bounds[2]] : [bounds[1], bounds[3]];
                    brush.move(el, selection);
                });
            } finally {
                this._suppressBrushEvents = false;
            }
        }
        this.syncSelectedMarksFromFeatures();
        this.renderSelection();
    }

    /**
     * Returns the active selection as source feature ids.
     */
    get selection(): AutkId[] {
        return Array.from(this._selectedFeatureIds);
    }

    /**
     * Returns the typed event emitter used by this plot instance.
     */
    get events(): EventEmitter<PlotEventRecord> {
        return this._plotEvents;
    }

    /**
     * Replaces the source collection, retains surviving selected IDs, clears hover, and redraws.
     *
     * If validation or drawing fails, restores the previous collection, selection, hover state,
     * and rendered plot before rethrowing the error.
     *
     * @param collection New GeoJSON collection to render.
     * @throws If the replacement collection is invalid for the plot's attributes or fails to draw.
     */
    updateCollection(collection: import('geojson').FeatureCollection<Geometry | null, GeoJsonProperties>): void {
        if (!collection || !Array.isArray(collection.features)) {
            throw new TypeError('Plot updateCollection requires a GeoJSON FeatureCollection with a features array.');
        }

        const prevIndex = this._featuresById;
        const prevSourceFeatures = this._sourceFeatures;
        const prevSelectedMarkDatums = new Set(this._selectedMarkDatums);
        const prevSelectedFeatureIds = new Set(this._selectedFeatureIds);
        const prevSelectionOrigin = this._selectionOrigin;
        const prevSelectionShares = this._selectionShares;
        const retainedShares = this._selectionOrigin === 'local' ? this.selectionEventData().shares : prevSelectionShares;
        const prevHasSelectionCoverage = this._hasSelectionCoverage;
        const prevExternalIdsBySeries = new Map(
            Array.from(this._externalIdsBySeries, ([seriesKey, ids]) => [seriesKey, new Set(ids)]),
        );
        const prevLocalGroupedRowIds = new Set(this._localGroupedRowIds);
        const hoveredId = this._hoveredMark?.getAttribute('data-autk-provenance');
        const prevHoverFeatureIds = new Set(this._hoverFeatureIds);
        const prevBrushes = new Map(this._activeBrushes);
        // Parallel axes store hit rectangles in mark coordinates and D3 selections in axis coordinates.
        const brushSelections = new Map<string, d3.BrushSelection>();
        this._div.querySelectorAll<SVGGElement>('.autkBrush').forEach((node, i) => {
            const key = node.getAttribute('autkBrushId') || String(i);
            const selection = d3.brushSelection(node);
            if (selection) brushSelections.set(key, selection);
        });

        this._featuresById = indexFeatures(collection);
        this._sourceFeatures = [...this._featuresById.values()];
        this._selectedMarkDatums = new Set();
        this._selectedFeatureIds = new Set();
        this._selectionOrigin = null;
        this._selectionShares = undefined;
        this._hasSelectionCoverage = false;
        this._externalIdsBySeries.clear();
        this._localGroupedRowIds.clear();
        this._hoveredMark = null;
        this._hoverFeatureIds.clear();
        this._hoverPainted.clear();
        this._activeBrushes.clear();
        this.clearBrushVisuals();
        this._brushBehaviors.clear();

        try {
            this.draw();
            if (prevSelectedFeatureIds.size) this.setSelection([...prevSelectedFeatureIds], retainedShares);
        } catch (error) {
            this._featuresById = prevIndex;
            this._sourceFeatures = prevSourceFeatures;
            this._selectedMarkDatums = prevSelectedMarkDatums;
            this._selectedFeatureIds = prevSelectedFeatureIds;
            this._selectionOrigin = prevSelectionOrigin;
            this._selectionShares = prevSelectionShares;
            this._hasSelectionCoverage = prevHasSelectionCoverage;
            this._externalIdsBySeries = prevExternalIdsBySeries;
            this._localGroupedRowIds = prevLocalGroupedRowIds;
            this._hoverFeatureIds = prevHoverFeatureIds;
            this._brushBehaviors.clear();
            this.draw();
            if (hoveredId) {
                this._hoveredMark = this._div.querySelector<HTMLElement | SVGElement>(
                    `.autkMark[data-autk-provenance="${CSS.escape(hoveredId)}"]`,
                );
            }
            this._activeBrushes = prevBrushes;
            this._suppressBrushEvents = true;
            try {
                this._div.querySelectorAll<SVGGElement>('.autkBrush').forEach((node, i) => {
                    const key = node.getAttribute('autkBrushId') || String(i);
                    const selection = brushSelections.get(key);
                    if (selection) this._brushBehaviors.get(key)?.move(d3.select<SVGGElement, unknown>(node), selection);
                });
            } finally {
                this._suppressBrushEvents = false;
            }
            this.syncSelectedMarksFromFeatures();
            this.renderSelection();
            this.paintHover();
            throw error;
        }
    }

    /**
     * Applies an externally authored selection to the plot.
     *
     * @param selection Source feature ids to highlight.
     * @param shares Optional selected series and coverage, keyed by feature ID.
     */
    setSelection(selection: readonly AutkId[], shares?: SelectionShares): void {
        if (Array.isArray(shares)) throw new TypeError('Plot shares must be keyed by source feature ID.');
        this._selectedFeatureIds = new Set(selection.filter(id => this._featuresById.has(id)));
        this._selectionShares = undefined;
        if (shares) {
            this._selectionShares = {};
            for (const id of this._selectedFeatureIds) {
                if (shares[id]) this._selectionShares[id] = shares[id];
            }
        }
        this._externalIdsBySeries.clear();
        this._hasSelectionCoverage = this.selection.some(id => {
            const entry = this._selectionShares?.[id];
            return !!entry?.feature || !!entry?.series?.some(series => series.selectedUnits !== undefined);
        });
        this._selectionOrigin = this._selectedFeatureIds.size > 0 ? 'external' : null;
        this.syncSelectedMarksFromFeatures();
        // A selection from elsewhere replaces this plot's own: its brush no longer describes it.
        this._activeBrushes.clear();
        this.clearBrushVisuals();
        this.renderSelection();
    }

    /** Registered plots supply scale projections for data-space replay. */
    protected projectBrush(_extent: DataBrushExtent): BrushProjection {
        return { applied: false, reason: 'no-scale' };
    }

    /**
     * Programmatically positions (or clears with `null`) the active D3 brush rectangle
     * and recomputes the selected marks inside it without emitting brush events.
     *
     * @param extent Brush extent in data coordinates, plot-local pixels or normalized bounds, or `null` to clear.
     * @param options.selection Keep these saved feature IDs when replaying the rectangle.
     */
    setBrushExtent(extent: BrushExtent | DataBrushExtent | null, options: { selection?: readonly AutkId[] } = {}): void | BrushReplayResult {
        if (extent && extent.pixels === undefined) {
            const twoDimensional = this._enabledEvents.includes(PlotEvent.BRUSH);
            if (!this._brushBehaviors.has(extent.dimension ?? '0')) return { applied: false, reason: 'no-scale' };
            if (!twoDimensional && ((extent.data?.x && !this._enabledEvents.includes(PlotEvent.BRUSH_X))
                || (extent.data?.y && !this._enabledEvents.includes(PlotEvent.BRUSH_Y)))) {
                return { applied: false, reason: 'invalid' };
            }
            const projected = this.projectBrush(extent);
            if (!projected.applied) return projected;
            this.moveBrush({ pixels: projected.pixels, dimension: extent.dimension }, options);
            return { applied: true, clipped: projected.clipped };
        }
        this.moveBrush(extent, options);
    }

    private moveBrush(extent: BrushExtent | null, options: { selection?: readonly AutkId[] }, visualOnly = false): void {
        if (!extent) {
            this._activeBrushes.clear();
            this._selectedMarkDatums.clear();
            this._selectedFeatureIds.clear();
            this._selectionOrigin = null;
            this.clearBrushVisuals();
            this.renderSelection();
            return;
        }
        const innerWidth = Math.max(0, this._width - this._margins.left - this._margins.right);
        const innerHeight = Math.max(0, this._height - this._margins.top - this._margins.bottom);
        const x = extent.normalized?.x?.map(value => value * innerWidth) ?? extent.pixels.x;
        const y = extent.normalized?.y?.map(value => value * innerHeight) ?? extent.pixels.y;
        const clamp = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
        const x0 = x ? clamp(Math.min(x[0], x[1]), innerWidth) : 0;
        const x1 = x ? clamp(Math.max(x[0], x[1]), innerWidth) : innerWidth;
        const y0 = y ? clamp(Math.min(y[0], y[1]), innerHeight) : 0;
        const y1 = y ? clamp(Math.max(y[0], y[1]), innerHeight) : innerHeight;

        if (options.selection !== undefined) this.setSelection(options.selection);
        const plot = this;
        const marksGroup = d3.select(this._div).select<SVGGElement>('.autkMarksGroup');
        const parseTranslate = (t: string | null) => {
            const delta = t?.match(/translate\(([-\d.]+),\s*([-\d.]+)\)/);
            return [delta ? parseFloat(delta[1]) : 0, delta ? parseFloat(delta[2]) : 0];
        };
        let matched = false;
        this._suppressBrushEvents = true;
        try {
            d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush').each(function (_d, i) {
                const el = d3.select<SVGGElement, unknown>(this);
                const dim = el.attr('autkBrushId');
                const key = dim && dim.length > 0 ? dim : String(i);
                if (extent.dimension !== undefined ? key !== extent.dimension : i !== 0) return;
                const brush = plot._brushBehaviors.get(key);
                if (!brush) return;
                matched = true;
                let d3Selection: d3.BrushSelection;
                if (plot._enabledEvents.includes(PlotEvent.BRUSH)) {
                    plot._activeBrushes.set(key, [x0, y0, x1, y1]);
                    d3Selection = [[x0, y0], [x1, y1]];
                } else if (plot._enabledEvents.includes(PlotEvent.BRUSH_X)) {
                    plot._activeBrushes.set(key, [x0, -10, x1, plot._height]);
                    d3Selection = [x0, x1];
                } else {
                    const [cX, cY] = parseTranslate(el.attr('transform'));
                    const [mX, mY] = parseTranslate(marksGroup.attr('transform'));
                    const shiftX = cX - mX;
                    const shiftY = cY - mY;
                    const extWidth = 10;
                    plot._activeBrushes.set(key, [shiftX - extWidth, y0 + shiftY, shiftX + extWidth, y1 + shiftY]);
                    d3Selection = [y0, y1];
                }
                brush.move(el, d3Selection);
            });
        } finally {
            this._suppressBrushEvents = false;
        }
        if (matched && !visualOnly) {
            if (options.selection === undefined) this.resolveSelectionFromRects(this._activeBrushes);
            this.renderSelection();
        }
    }

    /**
     * Rehydrates local aggregated mark selection after `_data` is rebuilt.
     */
    protected override afterDataRefresh(): void {
        this.restoreLocalSelectionAfterDraw();
    }

    /**
     * Registers the rendered `.autkMark` nodes as provenance stage `M` and
     * redraws segregated marks for the new geometry.
     */
    protected override afterRender(): void {
        const marks = d3.select(this._div).selectAll<d3.BaseType, unknown>('.autkMark');
        const rowIds: ProvenanceId[] = [];
        marks.each((d) => {
            const id = this.rowIdOf(d);
            if (id) rowIds.push(id);
        });
        this._provenance.registerMarks(rowIds);

        marks.attr('data-autk-provenance', (d) => {
            const id = this.rowIdOf(d);
            return id ? markId(id) : null;
        });
        this.renderSegregatedMarks();
        this.renderProvenancePath();
        this.followHostWidth();
    }

    /**
     * Provenance path of the current selection.
     *
     * A local selection starts at the selected marks and goes back to the
     * source features (inverse query). A selection from another view starts at
     * the selected features and goes forward to the marks (direct query).
     *
     * @returns Query direction and reached stages, or `null` without a selection.
     */
    get selectionPath(): { direction: 'direct' | 'inverse'; path: ProvenancePath } | null {
        if (this._selectedFeatureIds.size === 0 || this._selectionOrigin === null) return null;

        if (this._selectionOrigin === 'local') {
            const marks: ProvenanceId[] = [];
            for (const datum of this._selectedMarkDatums) {
                const id = this.rowIdOf(datum);
                if (id) marks.push(markId(id));
            }
            if (marks.length > 0) return { direction: 'inverse', path: this._provenance.inverse(marks) };
        }
        return { direction: 'direct', path: this._provenance.direct(this.selection) };
    }

    /**
     * Draws, updates, or removes the provenance path widget under the plot.
     */
    protected renderProvenancePath(): void {
        if (!this._pathView || !this.segregatedEnabled || !this._provenance) {
            renderProvenancePathView(this._div, null);
            return;
        }

        const selected = this.selectionPath;
        const cardinalities = new Map(this._provenance.cardinalities.map(c => [`${c.source}→${c.target}`, c.cardinality]));
        // Mark parts by readable label (axis[0] of the row), at most three plus a count of the rest.
        // A second category (the y of a heat matrix cell) tells apart parts of the same first label.
        const segregated = this.segregatedParts();
        const partLabel = (datum: AutkDatum, mark: ProvenanceId) => {
            // A plot may have one field (a beeswarm): a missing field names nothing.
            const [firstField, secondField] = this.renderAxisAttributes;
            const label = firstField ? valueAtPath(datum, firstField) : undefined;
            const first = typeof label === 'number' && Number.isFinite(label) ? d3.format('~s')(label)
                : typeof label === 'string' && label.length > 0 ? label : mark;
            const second = secondField ? valueAtPath(datum, secondField) : undefined;
            return typeof second === 'string' && second !== '' && !Number.isFinite(Number(second)) ? `${first} · ${second}` : first;
        };
        // Fractional coverage (density) gives real unit weights: at most two decimals.
        const units = d3.format('.2~f');
        const parts = segregated.slice(0, 3).map(p => `${partLabel(p.datum, p.mark)}: ${units(p.part.selectedUnits)}/${units(p.part.totalUnits)}`);
        if (segregated.length > 3) parts.push(`+${segregated.length - 3}`);

        // Explain entities the selection loses at stages with a note (filter, top-k).
        const path = selected?.path ?? [];
        const notes = path.flatMap((step, index) => {
            if (!step.dropped || !step.note) return [];
            const label = path[index - 1]?.label ?? 'entities';
            const noun = step.dropped === 1 ? label.replace(/s$/, '') : label;
            return [`${step.dropped} ${noun} excluded at ${step.stage} — ${step.note}`];
        });

        renderProvenancePathView(this._div, {
            open: this._pathOpen,
            direction: selected?.direction ?? null,
            path,
            cardinalities,
            parts,
            notes,
            width: this._width,
            onToggle: () => {
                this._pathOpen = !this._pathOpen;
                this.renderProvenancePath();
            },
        });
    }

    /** Whether rendered rows aggregate features (`aggregated` projection) rather than being one per feature. */
    protected get aggregatesRows(): boolean {
        return this._selectionProjection === 'aggregated';
    }

    /**
     * Whether the plot draws the segregated view, regardless of the current
     * selection. Plots may use it to lay out scales that fit partial marks.
     */
    protected get segregatedEnabled(): boolean {
        return this.supportsSegregatedView();
    }

    /**
     * Highlight color of the plot: the provenance color for plots with the
     * segregated view, the plain highlight color for plots without it.
     */
    protected get highlightColor(): string {
        return this.segregatedEnabled ? PlotStyle.provenance : PlotStyle.highlight;
    }

    /**
     * Whether marks currently show only their selected part (segregated view).
     *
     * Requires the view to be enabled and supported by the plot, and a
     * selection that came from another view: aggregated rows split by the
     * selected features (direct direction), or one-to-one rows split by the
     * feature shares sent along with the selection (inverse direction). A local
     * selection picks whole marks, so it keeps the whole-mark highlight.
     */
    protected get segregatedActive(): boolean {
        if (!this.segregatedEnabled) return false;
        if (this._selectionOrigin !== 'external' || this._selectedFeatureIds.size === 0) return false;
        return this._selectionProjection === 'aggregated' || this._hasSelectionCoverage;
    }

    /** Feature IDs eligible for an external highlight of this row's series. */
    protected externalFeaturesOf(row: unknown): ReadonlySet<AutkId> {
        const rowId = this._seriesByRowId && this.rowIdOf(row);
        const series = rowId === undefined ? undefined : this._seriesByRowId?.get(rowId);
        if (series === undefined || !this._selectionShares) return this._selectedFeatureIds;
        let ids = this._externalIdsBySeries.get(series);
        if (!ids) {
            ids = new Set();
            for (const id of this._selectedFeatureIds) {
                const entries = this._selectionShares[id]?.series;
                if (!entries?.length || entries.some(entry => entry.id === series)) ids.add(id);
            }
            this._externalIdsBySeries.set(series, ids);
        }
        return ids;
    }

    /** Coverage for a one-to-one row; membership alone does not make it partial. */
    private externalShareOf(row: AutkDatum): FeatureShare | undefined {
        const id = row.autkIds?.[0];
        if (id === undefined || !this._selectedFeatureIds.has(id)) return undefined;
        const entry = this._selectionShares?.[id];
        const rowId = this._seriesByRowId && this.rowIdOf(row);
        const series = rowId === undefined ? undefined : this._seriesByRowId?.get(rowId);
        if (series === undefined || !entry?.series?.length) return entry?.feature;
        const match = entry.series.find(item => item.id === series);
        return match?.selectedUnits === undefined ? undefined : match;
    }

    /**
     * Builds the event payload for the current selection.
     *
     * Aggregating plots add the share of each selected feature covered by the
     * selected marks, so receiving one-to-one plots can split their marks.
     *
     * @returns Selected source IDs, plus coverage and/or series membership when available.
     */
    protected selectionEventData(): PlotEventData {
        const selection = this.selection;
        if (this._selectionOrigin !== 'local') return { selection };
        const aggregated = this.segregatedEnabled && this._selectionProjection === 'aggregated';
        if (!aggregated && !this._seriesByRowId) return { selection };

        const rows = new Map<ProvenanceId, AutkDatum>();
        for (const datum of this._selectedMarkDatums) {
            const id = this.rowIdOf(datum);
            if (id !== undefined) rows.set(id, datum as AutkDatum);
        }
        const shares = aggregated ? this._provenance.featureShares(rows.keys(), this._seriesByRowId) : {};
        if (this._seriesByRowId) {
            for (const [rowId, datum] of rows) {
                const id = this._seriesByRowId.get(rowId);
                if (id === undefined) continue;
                for (const feature of datum.autkIds ?? []) {
                    const entry = shares[feature] ??= {};
                    const list = entry.series ??= [];
                    if (!list.some(series => series.id === id)) list.push({ id });
                }
            }
        }
        return { selection, shares };
    }

    /**
     * Whether the plot draws segregated marks. An extension hook for subclasses;
     * `RegisteredPlot` overrides it.
     *
     * @returns `true` when `renderSegregatedMarks()` is implemented for the current configuration.
     */
    protected supportsSegregatedView(): boolean {
        return false;
    }

    /**
     * Draws, updates, or clears the partial marks of the segregated view from
     * `segregatedSelection` (`RegisteredPlot` overrides it).
     */
    protected renderSegregatedMarks(): void {}

    /** Draws or clears the partial marks of a hover from another view. */
    protected renderHoverParts(_wholeMarks: ReadonlySet<string>): void {}

    private get showHoverParts(): boolean {
        return this._hoverFeatureIds.size > 0 && this._selectionProjection === 'aggregated' && !this._hoverWhole;
    }

    /** Parts of the marks produced by the hovered features, for an aggregated plot. */
    protected hoverParts(): SegregatedPart[] {
        if (!this.showHoverParts) return [];
        const parts: SegregatedPart[] = [];
        for (const datum of this._data) {
            const rowId = this.rowIdOf(datum);
            if (!rowId) continue;
            const part = this._provenance.contribution(rowId, this._hoverFeatureIds);
            if (part.value === null) continue;
            const ratio = part.additive && part.totalValue
                ? (part.value ?? 0) / part.totalValue
                : part.selectedUnits / part.totalUnits;
            parts.push({ datum, mark: markId(rowId), part, fraction: Math.min(1, Math.max(0, ratio)) });
        }
        return parts;
    }

    /**
     * Part of each rendered row produced by the current external selection.
     *
     * Aggregated rows use the contribution of the selected features. One-to-one
     * rows use the feature shares received with the selection.
     *
     * @returns One entry per row that receives at least one selected unit, or
     * an empty list when the segregated view is inactive.
     */
    protected segregatedParts(): SegregatedPart[] {
        if (!this.segregatedActive) return [];

        const parts: SegregatedPart[] = [];
        for (const datum of this._data) {
            const rowId = this.rowIdOf(datum);
            if (!rowId) continue;

            let part: MarkContribution;
            if (this._selectionProjection === 'aggregated') {
                part = this._provenance.contribution(rowId, this.externalFeaturesOf(datum));
            } else {
                const share = this.externalShareOf(datum);
                if (!share) continue;
                part = {
                    selectedUnits: share.selectedUnits,
                    totalUnits: share.totalUnits,
                    value: share.selectedUnits,
                    totalValue: share.totalUnits,
                    additive: true,
                };
            }
            if (part.value === null) continue;

            const ratio = part.additive && part.totalValue
                ? (part.value ?? 0) / part.totalValue
                : part.selectedUnits / part.totalUnits;
            parts.push({ datum, mark: markId(rowId), part, fraction: Math.min(1, Math.max(0, ratio)) });
        }
        return parts;
    }

    /**
     * Attaches interaction handlers requested by the plot configuration.
     *
     * @throws Never throws.
     */
    public configureSignalListeners(): void {
        this.configureTouchInteractionStyles();

        for (const event of this._enabledEvents) {
            if (event === PlotEvent.CLICK) {
                this.clickEvent();
            } else if (event === PlotEvent.HOVER) {
                this.hoverEvent();
            } else if (event === PlotEvent.BRUSH) {
                this.brushEvent();
            } else if (event === PlotEvent.BRUSH_X) {
                this.brushXEvent();
            } else if (event === PlotEvent.BRUSH_Y) {
                this.brushYEvent();
            }
        }
    }

    /** Read local coordinates before redraw, while the old scale and axis offsets still exist. */
    private snapshotBrushes(): BrushExtent[] {
        const extents: BrushExtent[] = [];
        this._div.querySelectorAll<SVGGElement>('.autkBrush').forEach(node => {
            const rect = d3.brushSelection(node);
            if (!rect) return;
            const pixels: BrushExtent['pixels'] = {};
            if (Array.isArray(rect[0])) {
                const [[x0, y0], [x1, y1]] = rect as [[number, number], [number, number]];
                pixels.x = [x0, x1];
                pixels.y = [y0, y1];
            } else {
                pixels[this._enabledEvents.includes(PlotEvent.BRUSH_X) ? 'x' : 'y'] = rect as [number, number];
            }
            extents.push(this.brushExtent(pixels, node.getAttribute('autkBrushId') || undefined));
        });
        return extents;
    }

    /** Changes the touch policy. During a brush gesture the change waits for its end. */
    setTouchMode(mode: NonNullable<PlotConfig['touchMode']>): void {
        if (this.brushing.size > 0) {
            this.pendingTouchMode = mode;
            return;
        }
        this.touchMode = mode;
        const plot = this;
        d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush').each(function (_, i) {
            const key = this.getAttribute('autkBrushId') || String(i);
            const brush = plot._brushBehaviors.get(key);
            if (brush) plot.installBrush(brush, d3.select<SVGGElement, unknown>(this), key);
        });
        this.configureTouchInteractionStyles();
    }

    protected configureTouchInteractionStyles(): void {
        const root = d3.select(this._div);
        const action = this.touchMode === 'legacy' ? 'none' : 'pan-y pinch-zoom';
        root.selectAll('svg, .autkMarksGroup, .autkClear').style('touch-action', action);
        root.selectAll('.autkBrush').style('touch-action', this.touchMode === 'scroll' ? action : 'none');
        root.on('pointerdown.autkTouch', (e: PointerEvent) => {
            if (e.pointerType === 'touch') this.setPointerHover(null);
        }, true);
    }

    private configureBrush(brush: d3.BrushBehavior<unknown>, group: d3.Selection<SVGGElement, unknown, null, undefined>, key: string): void {
        const filter = brush.filter();
        const plot = this;
        brush.filter(function (event, datum) {
            if (plot.activeTouch || !filter.call(this, event, datum)) return false;
            if (event.type === 'touchstart') {
                plot.activeTouch = { key, identifier: event.touches[0].identifier, saved: plot.snapshotSelection() };
            }
            return true;
        });
        this.installBrush(brush, group, key);
    }

    private installBrush(brush: d3.BrushBehavior<unknown>, group: d3.Selection<SVGGElement, unknown, null, undefined>, key: string): void {
        // Filtering only touchstart leaves D3 move/end callbacks without a gesture emitter.
        group.on('touchstart.brush touchmove.brush touchend.brush touchcancel.brush', null);
        brush.handleSize(this.touchMode === 'legacy' ? 6 : 16)
            .touchable(() => this.touchMode !== 'scroll' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in group.node()!));
        group.call(brush);
        this.bindBrushTouch(group, key);
        // D3 sets touch-action during installation, so apply the requested policy last.
        group.style('touch-action', this.touchMode === 'scroll' ? 'pan-y pinch-zoom' : 'none');
    }

    /** D3 reads page-wide touches. Give it only the contact that owns this brush, even across axes. */
    private bindBrushTouch(group: d3.Selection<SVGGElement, unknown, null, undefined>, key: string): void {
        const node = group.node()!;
        for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
            const listener = group.on(type + '.brush');
            if (!listener) continue;
            group.on(type + '.brush', (event: TouchEvent, datum) => {
                const start = type === 'touchstart';
                const ending = type === 'touchend' || type === 'touchcancel';
                if (start && (this.brushing.size || event.ctrlKey)) return;
                const owner = this.activeTouch;
                if (!start && owner?.key !== key) return;
                const contact = Array.from(event.changedTouches).find(touch => start
                    ? node.contains(touch.target as Node) : touch.identifier === owner?.identifier);
                if (!contact) return;
                // Preserve the real target and forward cancellation to the browser event.
                listener.call(node, {
                    type, target: event.target, touches: ending ? [] : [contact], changedTouches: [contact],
                    preventDefault: () => event.preventDefault(),
                    stopImmediatePropagation: () => event.stopImmediatePropagation(),
                }, datum);
            });
        }
    }

    /** Follows the gesture around a brush handler, so work that replaces the brush can wait for its end. */
    private brushHandler(
        type: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y,
        key: string,
        handle: (event: any) => void,
    ): (event: any) => void {
        return event => {
            if (this._suppressBrushEvents) return;
            if (event.type === 'start' && event.sourceEvent) this.brushing.add(key);
            try {
                if (!this.cancelledBrush(event, type, key)) handle(event);
            } finally {
                if (event.type === 'end') {
                    this.brushing.delete(key);
                    this.settleBrushes();
                }
            }
        };
    }

    /** Applies the touch mode and resize that waited for the last active brush. */
    private settleBrushes(): void {
        if (this.brushing.size > 0) return;
        const mode = this.pendingTouchMode;
        this.pendingTouchMode = undefined;
        if (mode) this.setTouchMode(mode);
        if (this.pendingResize) {
            this.pendingResize = false;
            this.queueResize();
        }
    }

    /** Copies the whole selection state, including where it came from and partial coverage. */
    private snapshotSelection() {
        return {
            marks: new Set(this._selectedMarkDatums),
            ids: new Set(this._selectedFeatureIds),
            origin: this._selectionOrigin,
            shares: this._selectionShares,
            hasCoverage: this._hasSelectionCoverage,
            groupedRows: new Set(this._localGroupedRowIds),
            brushes: this.snapshotBrushes(),
        };
    }

    private restoreSelection(saved: ReturnType<PlotBaseInteractive['snapshotSelection']>): void {
        this._selectedMarkDatums = saved.marks;
        this._selectedFeatureIds = saved.ids;
        this._selectionOrigin = saved.origin;
        this._selectionShares = saved.shares;
        this._hasSelectionCoverage = saved.hasCoverage;
        this._localGroupedRowIds = saved.groupedRows;
        this._externalIdsBySeries.clear();
        this._activeBrushes.clear();
        this.clearBrushVisuals();
        for (const extent of saved.brushes) this.moveBrush(extent, {}, true);
        this.renderSelection();
    }

    /** Restore the state before a cancelled touch and commit it, since listeners already received the partial brush. */
    private cancelledBrush(event: d3.D3BrushEvent<unknown>, type: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y, key: string): boolean {
        if (event.type !== 'end' || this.activeTouch?.key !== key) return false;
        const { saved } = this.activeTouch;
        this.activeTouch = undefined;
        if (event.sourceEvent?.type !== 'touchcancel') return false;
        this.restoreSelection(saved);
        this.events.emit(type, {
            ...this.selectionEventData(),
            // Coverage received from another view goes back unchanged.
            ...(saved.origin === 'external' && saved.shares ? { shares: saved.shares } : {}),
            extent: saved.brushes.find(brush => (brush.dimension ?? '0') === key) ?? null,
            phase: 'end',
            source: 'pointer',
        });
        return true;
    }

    /**
     * Resolves the color for a rendered mark datum.
     *
     * Selection highlight takes precedence over data-driven color encoding.
     *
     * @param d Bound datum for the mark.
     * @param includeSelection Whether to use the highlight color for selected rows.
     * @returns CSS color string for the mark.
     */
    protected getMarkColor(d: unknown, includeSelection = true): string {
        const datum = d as AutkDatum;

        if (includeSelection && this.isMarkHighlighted(d)) {
            return this.highlightColor;
        }

        const colorAttribute = this.renderColorAttribute;
        if (!colorAttribute || !this._resolvedDomain) {
            return PlotStyle.default;
        }

        if (typeof this._resolvedDomain[0] === 'string') {
            const categories = this._resolvedDomain as string[];
            const rawValue = valueAtPath(datum, colorAttribute);
            if (rawValue === null || rawValue === undefined) {
                return PlotStyle.default;
            }

            const rawVal = String(rawValue);
            const idx = categories.indexOf(rawVal);
            if (idx < 0) {
                return PlotStyle.default;
            }

            const t = categories.length <= 1 ? 0 : idx / (categories.length - 1);
            const scale = ColorMap.isCategorical(this._colorScale) ? this._colorScale : ColorMapInterpolator.CAT_OBSERVABLE10;
            const { r, g, b } = ColorMap.getColor(t, scale, categories);
            return `rgb(${r},${g},${b})`;
        }

        const rawValue = valueAtPath(datum, colorAttribute);
        const rawVal = Number(rawValue);
        if (rawValue === null || rawValue === undefined || !Number.isFinite(rawVal)) {
            return PlotStyle.default;
        }

        const numDomain = this._resolvedDomain as [number, number] | [number, number, number];
        const { r, g, b } = ColorMap.getColor(rawVal, this._colorScale, numDomain);
        return `rgb(${r},${g},${b})`;
    }

    /**
     * Returns whether a rendered mark should be highlighted.
     *
     * @param d Bound datum for the mark.
     * @returns `true` when the mark belongs to the active selection.
     */
    protected isMarkHighlighted(d: unknown): boolean {
        if (d == null || typeof d !== 'object') return false;

        const datum = d as AutkDatum;
        if (this._selectionOrigin === 'external') {
            // Partial geometry replaces whole-mark styling only for rows with a part.
            if (this.segregatedActive && (this._selectionProjection === 'aggregated' || this.externalShareOf(datum))) return false;
            const ids = this.externalFeaturesOf(datum);
            return (datum.autkIds ?? []).some(id => ids.has(id));
        }
        if (this._seriesByRowId) return this._selectedMarkDatums.has(datum);

        if (this._selectionProjection === 'aggregated') {
            if (this._selectionOrigin === 'local') {
                return this._selectedMarkDatums.has(d as object);
            }
            return false;
        }

        if (this._selectedMarkDatums.has(d as object)) return true;

        if (this._selectedFeatureIds.size > 0) {
            return (datum.autkIds ?? []).some(fid => this._selectedFeatureIds.has(fid));
        }

        return false;
    }

    /**
     * Enables click-based selection for `.autkMark` nodes and clear overlays.
     */
    protected clickEvent(): void {
        const svgs = d3.select(this._div).selectAll('.autkMark');
        const cls = d3.select(this._div).selectAll('.autkClear');
        const plot = this;

        svgs.each(function (d) {
            d3.select(this).on('click', function (event) {
                event.stopPropagation();
                plot.toggleMarkSelection(d);
            });
        });

        cls.on('click', function () {
            plot._selectedMarkDatums = new Set();
            plot._selectedFeatureIds = new Set();
            plot._selectionOrigin = null;
            plot.renderSelection();
            plot.events.emit(PlotEvent.CLICK, { selection: [], source: 'pointer' });
        });

        // A brush overlay sits above the marks, so marks never receive pointer events there.
        // Hit-test through it instead, and ignore the click that ends a drag.
        if (this.hasBrushEvent()) {
            let down: [number, number] | null = null;
            d3.select(this._div).selectAll('.autkBrush')
                .on('pointerdown.autkBrushClick', function (event: PointerEvent) {
                    down = [event.clientX, event.clientY];
                })
                .on('pointermove.autkBrushClick', (event: PointerEvent) => {
                    if (down && Math.hypot(event.clientX - down[0], event.clientY - down[1]) > 4) down = null;
                })
                .on('pointercancel.autkBrushClick', () => { down = null; })
                .on('click.autkBrushClick', function (event: MouseEvent) {
                    const moved = down ? Math.hypot(event.clientX - down[0], event.clientY - down[1]) : Infinity;
                    down = null;
                    if (moved > 4) return;
                    const hit = plot.markAt(event.clientX, event.clientY);
                    if (hit) plot.toggleMarkSelection(hit.datum);
                });
        }
    }

    /** Adds or removes a row from the local selection and emits CLICK. */
    private toggleMarkSelection(d: unknown): void {
        if (d == null || typeof d !== 'object') return;
        // Linked highlights can cover just part of a mark. Expanding them into
        // whole marks on the first local click would select unrelated features.
        if (this._selectionOrigin === 'external' && (this._seriesByRowId || this._replaceLinkedSelectionOnClick)) {
            this._selectedMarkDatums.clear();
        }
        if (this._selectedMarkDatums.has(d as object)) {
            this._selectedMarkDatums.delete(d as object);
        } else {
            this._selectedMarkDatums.add(d as object);
        }
        this.syncSelectedFeaturesFromMarks();
        this._selectionOrigin = this._selectedFeatureIds.size > 0 ? 'local' : null;
        this.renderSelection();
        this.events.emit(PlotEvent.CLICK, { ...this.selectionEventData(), datum: d as AutkDatum, source: 'pointer' });
    }

    /** Whether the plot binds any rectangular brush. */
    private hasBrushEvent(): boolean {
        return this._enabledEvents.some(event => event === PlotEvent.BRUSH || event === PlotEvent.BRUSH_X || event === PlotEvent.BRUSH_Y);
    }

    /** The first `.autkMark` under a client point, also when a brush overlay covers it. */
    private markAt(clientX: number, clientY: number): { element: HTMLElement | SVGElement; datum: AutkDatum } | null {
        const elements = typeof document.elementsFromPoint === 'function'
            ? document.elementsFromPoint(clientX, clientY)
            : [];
        for (const element of elements) {
            if ((!(element instanceof SVGElement) && !(element instanceof HTMLElement))
                || !element.classList.contains('autkMark') || !this._div.contains(element)) continue;
            const datum = d3.select(element).datum();
            if (datum && typeof datum === 'object') return { element, datum: datum as AutkDatum };
        }
        return null;
    }

    /** Binds mouse hover to the rendered marks without changing their selection. */
    private hoverEvent(): void {
        const marks = d3.select(this._div).selectAll<d3.BaseType, unknown>('.autkMark');
        const plot = this;
        marks.on('mouseenter.autkHover', function (_event, datum) {
            if (Reflect.get(_event, 'sourceCapabilities')?.firesTouchEvents) return;
            if ((!(this instanceof SVGElement) && !(this instanceof HTMLElement))) return;
            plot.setPointerHover(this, datum);
        }).on('mouseleave.autkHover', function () {
            plot.setPointerHover(null);
        });

        d3.select(this._div)
            .on('pointerleave.autkHoverClear', () => this.setPointerHover(null))
            .on('pointercancel.autkHoverClear', () => this.setPointerHover(null));

        // A brush overlay covers the marks; hit-test through it while the pointer moves.
        if (this.hasBrushEvent()) {
            d3.select(this._div).selectAll('.autkBrush')
                .on('pointermove.autkBrushHover', function (event: PointerEvent) {
                    if (event.pointerType === 'touch' || event.buttons) return;
                    const hit = plot.markAt(event.clientX, event.clientY);
                    plot.setPointerHover(hit?.element ?? null, hit?.datum);
                })
                .on('pointerleave.autkBrushHover', function () {
                    plot.setPointerHover(null);
                });
        }

        if (this._hoveredMark && !this._div.contains(this._hoveredMark)) {
            this.setPointerHover(null);
        }
    }

    /** Sets or clears the mark under the pointer and emits HOVER when it changes. */
    private setPointerHover(node: HTMLElement | SVGElement | null, datum?: unknown): void {
        if (!datum || typeof datum !== 'object') {
            if (!this._hoveredMark) return;
            this._hoveredMark = null;
            this.paintHover();
            // A hover from another view stays until that view clears it.
            if (this._hoverFeatureIds.size === 0) this.events.emit(PlotEvent.HOVER, { selection: [], datum: null, source: 'pointer' });
            return;
        }
        if (this._hoveredMark === node) return;
        this._hoveredMark = node;
        this.paintHover();
        const row = datum as AutkDatum;
        this.events.emit(PlotEvent.HOVER, { selection: [...(row.autkIds ?? [])], datum: row, source: 'pointer' });
    }

    /**
     * Highlights the marks of these source features with the hover color, without changing selection.
     *
     * @param selection Source feature ids to hover; an empty list clears the external hover.
     * @param options.whole Light each aggregated mark that holds a hovered feature, instead of the feature's part of it.
     */
    public setHover(selection: readonly AutkId[], { whole = false }: { whole?: boolean } = {}): void {
        this._hoverWhole = whole;
        this._hoverFeatureIds = new Set(selection.filter(id => this._featuresById.has(id)));
        this.paintHover();
    }

    /** Repaints hovered marks and restores the marks that stopped being hovered. */
    private paintHover(): void {
        const next = new Set<HTMLElement | SVGElement>();
        const wholeMarks = new Set<string>();
        const parts = this.showHoverParts;
        d3.select(this._div).selectAll<d3.BaseType, unknown>('.autkMark').each((datum, i, nodes) => {
            const node = nodes[i];
            if (!(node instanceof SVGElement) && !(node instanceof HTMLElement)) return;
            const external = !parts && this._hoverFeatureIds.size > 0
                && (datum as AutkDatum | null)?.autkIds?.some(id => this._hoverFeatureIds.has(id));
            if (this._hoveredMark !== node && !external) return;
            if (external && this._hoverWhole) {
                const mark = node.getAttribute('data-autk-provenance');
                if (mark) wholeMarks.add(mark);
            }
            next.add(node);
            node.style.setProperty(node instanceof SVGElement ? this._colorProperty : 'background-color', PlotStyle.hover);
            // Line-like marks thicken as well as recolor while hovered.
            if (node instanceof SVGElement && this._colorProperty === 'stroke') node.style.setProperty('stroke-width', '4');
        });
        for (const node of this._hoverPainted) {
            if (!next.has(node) && node.isConnected) {
                this.applyMarkStyles(d3.select(node) as unknown as d3.Selection<d3.BaseType, unknown, HTMLElement, unknown>);
            }
        }
        this._hoverPainted = next;
        this.renderHoverParts(wholeMarks);
    }

    /** Adds axis data bounds to brush-local SVG bounds when the renderer knows the scales. */
    protected brushExtent(pixels: BrushExtent['pixels'], dimension?: string): BrushExtent {
        const width = Math.max(1, this._width - this._margins.left - this._margins.right);
        const height = Math.max(1, this._height - this._margins.top - this._margins.bottom);
        const normalized: BrushExtent['pixels'] = {};
        if (pixels.x) normalized.x = [pixels.x[0] / width, pixels.x[1] / width];
        if (pixels.y) normalized.y = [pixels.y[0] / height, pixels.y[1] / height];
        return dimension === undefined ? { pixels, normalized } : { pixels, normalized, dimension };
    }

    /**
     * Enables 2D rectangular brushing interactions.
     */
    protected brushEvent(): void {
        const brushable = d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush');
        const plot = this;

        brushable
            .each(function (_d, i) {
                const cBrush = d3.select<SVGGElement, unknown>(this);
                const dim = cBrush.attr('autkBrushId');
                const brushKey = dim && dim.length > 0 ? dim : String(i);

                const brush = d3.brush()
                    .extent([[0, 0], [plot._width - plot._margins.left - plot._margins.right, plot._height - plot._margins.top - plot._margins.bottom]])
                    .on('start brush end', plot.brushHandler(PlotEvent.BRUSH, brushKey, event => {
                        const phase = event.type as BrushPhase;
                        const source: PlotEventSource = event.sourceEvent ? 'pointer' : 'api';
                        if (event.selection) {
                            const [x0, y0] = event.selection[0];
                            const [x1, y1] = event.selection[1];
                            plot._activeBrushes.set(brushKey, [x0, y0, x1, y1]);
                            plot.resolveSelectionFromRects(plot._activeBrushes);
                            plot.renderSelection();
                            const extent = plot.brushExtent({ x: [x0, x1], y: [y0, y1] }, dim || undefined);
                            plot.events.emit(PlotEvent.BRUSH, { ...plot.selectionEventData(), extent, phase, source });
                        } else {
                            plot._activeBrushes.delete(brushKey);
                            plot.commitBrushSelection(PlotEvent.BRUSH, plot._activeBrushes, phase, source);
                        }
                    }));
                plot._brushBehaviors.set(brushKey, brush);
                plot.configureBrush(brush, cBrush, brushKey);
            });
    }

    /**
     * Enables horizontal brushing interactions.
     */
    protected brushXEvent(): void {
        const brushable = d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush');
        const plot = this;

        const nBrush = brushable.size();
        const extent: [[number, number], [number, number]] = (nBrush > 1)
            ? [[-10, 0], [10, plot._height - plot._margins.top - plot._margins.bottom]]
            : [[0, 0], [plot._width - plot._margins.left - plot._margins.right, plot._height - plot._margins.top - plot._margins.bottom]];

        brushable
            .each(function (_d, i) {
                const cBrush = d3.select<SVGGElement, unknown>(this);
                const dim = cBrush.attr('autkBrushId');
                const brushKey = dim && dim.length > 0 ? dim : String(i);

                const brush = d3.brushX()
                    .extent(extent)
                    .on('start brush end', plot.brushHandler(PlotEvent.BRUSH_X, brushKey, event => {
                        const phase = event.type as BrushPhase;
                        const source: PlotEventSource = event.sourceEvent ? 'pointer' : 'api';
                        if (event.selection) {
                            const x0 = event.selection[0];
                            const y0 = -10;
                            const x1 = event.selection[1];
                            const y1 = plot._height;

                            plot._activeBrushes.set(brushKey, [x0, y0, x1, y1]);
                            plot.resolveSelectionFromRects(plot._activeBrushes);
                            plot.renderSelection();
                            const extent = plot.brushExtent({ x: [x0, x1] }, dim || undefined);
                            plot.events.emit(PlotEvent.BRUSH_X, { ...plot.selectionEventData(), extent, phase, source });
                        } else {
                            plot._activeBrushes.delete(brushKey);
                            plot.commitBrushSelection(PlotEvent.BRUSH_X, plot._activeBrushes, phase, source);
                        }
                    }));
                plot._brushBehaviors.set(brushKey, brush);
                plot.configureBrush(brush, cBrush, brushKey);
            });
    }

    /**
     * Enables vertical brushing interactions.
     */
    protected brushYEvent(): void {
        const brushable = d3.select(this._div).selectAll<SVGGElement, unknown>('.autkBrush');
        const marksGroup = d3.select(this._div).select<SVGGElement>('.autkMarksGroup');
        const plot = this;

        const nBrush = brushable.size();
        const extent: [[number, number], [number, number]] = (nBrush > 1)
            ? [[-10, 0], [10, plot._height - plot._margins.top - plot._margins.bottom]]
            : [[0, 0], [plot._width - plot._margins.left - plot._margins.right, plot._height - plot._margins.top - plot._margins.bottom]];

        brushable
            .each(function (_d, i) {
                const cBrush = d3.select<SVGGElement, unknown>(this);
                const dim = cBrush.attr('autkBrushId');
                const brushKey = dim && dim.length > 0 ? dim : String(i);

                const brush = d3.brushY()
                    .extent(extent)
                    .on('start brush end', plot.brushHandler(PlotEvent.BRUSH_Y, brushKey, event => {
                        const phase = event.type as BrushPhase;
                        const source: PlotEventSource = event.sourceEvent ? 'pointer' : 'api';
                        if (event.selection) {
                            const cTransform = cBrush.attr('transform');
                            const mTransform = marksGroup.attr('transform');
                            const parse = (t: string | null) => {
                                const delta = t?.match(/translate\(([-\d.]+),\s*([-\d.]+)\)/);
                                return [delta ? parseFloat(delta[1]) : 0, delta ? parseFloat(delta[2]) : 0];
                            };
                            const [cX, cY] = parse(cTransform);
                            const [mX, mY] = parse(mTransform);

                            const shiftX = cX - mX;
                            const shiftY = cY - mY;
                            const extWidth = 10;

                            const x0 = shiftX - extWidth;
                            const y0 = event.selection[0] + shiftY;
                            const x1 = shiftX + extWidth;
                            const y1 = event.selection[1] + shiftY;

                            plot._activeBrushes.set(brushKey, [x0, y0, x1, y1]);
                            plot.resolveSelectionFromRects(plot._activeBrushes);
                            plot.renderSelection();
                            const extent = plot.brushExtent({ y: [event.selection[0], event.selection[1]] }, dim || undefined);
                            plot.events.emit(PlotEvent.BRUSH_Y, { ...plot.selectionEventData(), extent, phase, source });
                        } else {
                            plot._activeBrushes.delete(brushKey);
                            plot.commitBrushSelection(PlotEvent.BRUSH_Y, plot._activeBrushes, phase, source);
                        }
                    }));
                plot._brushBehaviors.set(brushKey, brush);
                plot.configureBrush(brush, cBrush, brushKey);
            });
    }

    /**
     * Refreshes rendered marks to reflect the current selection state.
     */
    public override draw(): void {
        // Replacing the brush elements ends any gesture on them.
        this.brushing.clear();
        this.activeTouch = undefined;
        this.touchMode = this.pendingTouchMode ?? this.touchMode;
        this.pendingTouchMode = undefined;
        super.draw();
        this.paintHover();
        this.settleBrushes();
    }

    protected renderSelection(): void {
        const svgs = d3.select(this._div).selectAll<d3.BaseType, unknown>('.autkMark');
        this.applyMarkStyles(svgs);
        this.renderSegregatedMarks();
        this.renderProvenancePath();
        this.onSelectionUpdated();
        this.paintHover();
    }

    /**
     * Applies interaction-aware styling to rendered marks.
     *
     * @param svgs Selection containing rendered mark nodes.
     */
    protected applyMarkStyles(svgs: d3.Selection<d3.BaseType, unknown, HTMLElement, unknown>): void {
        svgs.style(this._colorProperty, (d: unknown) => this.getMarkColor(d));
    }

    /**
     * Hook invoked after mark selection styles have been refreshed.
     */
    protected onSelectionUpdated(): void {}

    /**
     * Resolves selected source ids by testing rendered marks against brush rectangles.
     *
     * @param activeBrushes Active brush rectangles keyed by brush host id.
     * @returns Selected source feature ids.
     */
    protected resolveSelectionFromRects(activeBrushes: Map<string, [number, number, number, number]>): AutkId[] {
        const vertical = this._enabledEvents.includes(PlotEvent.BRUSH_Y)
            && !this._enabledEvents.includes(PlotEvent.BRUSH) && !this._enabledEvents.includes(PlotEvent.BRUSH_X);
        const brushes = Array.from(activeBrushes, ([key, rect]) => ({
            rect, position: vertical ? this.axisBrushPositions.get(key) : undefined,
        }));
        if (brushes.length === 0) return [];

        const marksGroup = d3.select(this._div).select<SVGGElement>('.autkMarksGroup');

        this._selectedMarkDatums = new Set();
        marksGroup.selectAll('.autkMark')
            .each((d, i: number, nodes) => {
                const node = nodes[i] as SVGGeometryElement | null;
                if (!node) return;

                const hits = brushes.map(({ rect, position }) => {
                    if (!position) return this.markIntersectsRect(node, ...rect);
                    const y = position(d as AutkDatum);
                    return y !== undefined && y >= rect[1] && y <= rect[3];
                });
                const selected = (this._MODE === 'and') ? hits.every(Boolean) : hits.some(Boolean);

                if (selected && d != null && typeof d === 'object') {
                    this._selectedMarkDatums.add(d as object);
                }
            });

        this.syncSelectedFeaturesFromMarks();
        this._selectionOrigin = this._selectedFeatureIds.size > 0 ? 'local' : null;
        return this.selection;
    }

    /**
     * Tests whether a rendered mark intersects the supplied brush rectangle.
     *
     * @param node SVG geometry node representing the mark.
     * @param x0 First rectangle x coordinate.
     * @param y0 First rectangle y coordinate.
     * @param x1 Second rectangle x coordinate.
     * @param y1 Second rectangle y coordinate.
     * @returns `true` when the mark intersects the rectangle.
     */
    protected markIntersectsRect(node: SVGGeometryElement, x0: number, y0: number, x1: number, y1: number): boolean {
        const tagName = node.tagName.toLowerCase();
        if (tagName === 'path') {
            return this.pathIntersectsRect(node as SVGPathElement, x0, y0, x1, y1);
        }
        return this.nodeIntersectsRect(node, x0, y0, x1, y1);
    }

    /**
     * Tests a generic SVG geometry node against a brush rectangle.
     *
     * @param node SVG geometry node representing the mark.
     * @param x0 First rectangle x coordinate.
     * @param y0 First rectangle y coordinate.
     * @param x1 Second rectangle x coordinate.
     * @param y1 Second rectangle y coordinate.
     * @returns `true` when the node intersects the rectangle.
     */
    protected nodeIntersectsRect(node: SVGGeometryElement, x0: number, y0: number, x1: number, y1: number): boolean {
        const rx0 = Math.min(x0, x1);
        const rx1 = Math.max(x0, x1);
        const ry0 = Math.min(y0, y1);
        const ry1 = Math.max(y0, y1);

        const bbox = node.getBBox();
        const bx0 = bbox.x;
        const by0 = bbox.y;
        const bx1 = bbox.x + bbox.width;
        const by1 = bbox.y + bbox.height;

        const bboxOverlaps = !(bx1 < rx0 || bx0 > rx1 || by1 < ry0 || by0 > ry1);
        if (!bboxOverlaps) return false;
        const bboxContained = bx0 >= rx0 && bx1 <= rx1 && by0 >= ry0 && by1 <= ry1;
        if (bboxContained) return true;

        const geomNode = node as any;
        if (typeof geomNode.getTotalLength === 'function' && typeof geomNode.getPointAtLength === 'function') {
            const total = geomNode.getTotalLength() as number;

            if (total > 0) {
                const steps = Math.min(128, Math.max(8, Math.ceil(total / 12)));
                for (let i = 0; i <= steps; i++) {
                    const p = geomNode.getPointAtLength((i / steps) * total) as DOMPoint;
                    if (p.x >= rx0 && p.x <= rx1 && p.y >= ry0 && p.y <= ry1) {
                        return true;
                    }
                }
                return false;
            }
        }

        return true;
    }

    /**
     * Restores locally selected aggregated marks after transformed rows are recreated.
     */
    private restoreLocalSelectionAfterDraw(): void {
        if (this._selectionOrigin !== 'local' || (!this._seriesByRowId && this._selectionProjection !== 'aggregated')) return;

        const selectedMarks = new Set<object>();
        for (const datum of this._data) {
            const selected = this._seriesByRowId
                ? this._localGroupedRowIds.has(this.rowIdOf(datum)!)
                : (datum.autkIds ?? []).some(fid => this._selectedFeatureIds.has(fid));
            if (selected) {
                selectedMarks.add(datum as object);
            }
        }
        this._selectedMarkDatums = selectedMarks;
        if (this._seriesByRowId) this.syncSelectedFeaturesFromMarks();
    }

    /**
     * Tests whether an SVG path intersects the supplied brush rectangle.
     *
     * @param node SVG path node representing the mark.
     * @param x0 First rectangle x coordinate.
     * @param y0 First rectangle y coordinate.
     * @param x1 Second rectangle x coordinate.
     * @param y1 Second rectangle y coordinate.
     * @returns `true` when the path intersects the rectangle.
     */
    private pathIntersectsRect(node: SVGPathElement, x0: number, y0: number, x1: number, y1: number): boolean {
        const rx0 = Math.min(x0, x1);
        const rx1 = Math.max(x0, x1);
        const ry0 = Math.min(y0, y1);
        const ry1 = Math.max(y0, y1);
        const segments = this.extractPathSegments(node);

        if (segments.length) {
            const pointInRect = (x: number, y: number): boolean => x >= rx0 && x <= rx1 && y >= ry0 && y <= ry1;

            const segmentsIntersect = (
                ax: number, ay: number, bx: number, by: number,
                cx: number, cy: number, dx: number, dy: number,
            ): boolean => {
                const orientation = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): number =>
                    (qy - py) * (rx - qx) - (qx - px) * (ry - qy);
                const onSegment = (px: number, py: number, qx: number, qy: number, rx: number, ry: number): boolean =>
                    qx >= Math.min(px, rx) && qx <= Math.max(px, rx) && qy >= Math.min(py, ry) && qy <= Math.max(py, ry);

                const o1 = orientation(ax, ay, bx, by, cx, cy);
                const o2 = orientation(ax, ay, bx, by, dx, dy);
                const o3 = orientation(cx, cy, dx, dy, ax, ay);
                const o4 = orientation(cx, cy, dx, dy, bx, by);

                if (o1 === 0 && onSegment(ax, ay, cx, cy, bx, by)) return true;
                if (o2 === 0 && onSegment(ax, ay, dx, dy, bx, by)) return true;
                if (o3 === 0 && onSegment(cx, cy, ax, ay, dx, dy)) return true;
                if (o4 === 0 && onSegment(cx, cy, bx, by, dx, dy)) return true;

                return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
            };

            const segmentIntersectsRect = (ax: number, ay: number, bx: number, by: number): boolean => {
                const sx0 = Math.min(ax, bx);
                const sx1 = Math.max(ax, bx);
                const sy0 = Math.min(ay, by);
                const sy1 = Math.max(ay, by);
                if (sx1 < rx0 || sx0 > rx1 || sy1 < ry0 || sy0 > ry1) {
                    return false;
                }

                return (
                    segmentsIntersect(ax, ay, bx, by, rx0, ry0, rx1, ry0) ||
                    segmentsIntersect(ax, ay, bx, by, rx1, ry0, rx1, ry1) ||
                    segmentsIntersect(ax, ay, bx, by, rx1, ry1, rx0, ry1) ||
                    segmentsIntersect(ax, ay, bx, by, rx0, ry1, rx0, ry0)
                );
            };

            for (const [ax, ay, bx, by] of segments) {
                if (pointInRect(ax, ay) || pointInRect(bx, by)) {
                    return true;
                }
                if (segmentIntersectsRect(ax, ay, bx, by)) {
                    return true;
                }
            }
            return false;
        }

        return this.nodeIntersectsRect(node, x0, y0, x1, y1);
    }

    /**
     * Extracts drawn line segments without connecting separate SVG subpaths.
     * Curved paths use the browser's geometry API instead.
     */
    private extractPathSegments(node: SVGPathElement): [number, number, number, number][] {
        const d = node.getAttribute('d') ?? '';
        if (!/[Mm]/.test(d) || /[CcSsQqTtAa]/.test(d)) return [];

        const tokens = d.match(/[MLHVZmlhvz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
        const segments: [number, number, number, number][] = [];
        let x = 0, y = 0, startX = 0, startY = 0;
        let cmd = '';
        let i = 0;
        while (i < tokens.length) {
            if (/^[MLHVZmlhvz]$/.test(tokens[i])) cmd = tokens[i++];
            const op = cmd.toUpperCase();
            const relative = cmd !== op;
            if (op === 'Z') {
                segments.push([x, y, startX, startY]);
                x = startX;
                y = startY;
                cmd = '';
                continue;
            }
            if (!cmd) return [];

            const nextX = op === 'V' ? x : Number(tokens[i++]) + (relative ? x : 0);
            const nextY = op === 'H' ? y : Number(tokens[i++]) + (relative ? y : 0);
            if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) return [];
            if (op === 'M') {
                startX = nextX;
                startY = nextY;
                // Extra coordinate pairs after a move are implicit line commands.
                cmd = relative ? 'l' : 'L';
            } else {
                segments.push([x, y, nextX, nextY]);
            }
            x = nextX;
            y = nextY;
        }
        return segments;
    }

    /**
     * Clears all brush visuals without emitting brush events.
     */
    private clearBrushVisuals(): void {
        this._suppressBrushEvents = true;
        const plot = this;
        d3.select(this._div)
            .selectAll<SVGGElement, unknown>('.autkBrush')
            .each(function (_d, i) {
                const el = d3.select<SVGGElement, unknown>(this);
                const dim = el.attr('autkBrushId');
                const brushKey = dim && dim.length > 0 ? dim : String(i);
                const brush = plot._brushBehaviors.get(brushKey);
                if (brush) {
                    brush.move(el, null);
                }
            });
        this._suppressBrushEvents = false;
    }

    /**
     * Finalizes brush selection state and emits the corresponding interaction event.
     *
     * @param event Interaction event emitted after the brush commit.
     * @param activeBrushes Currently active brush rectangles.
     */
    private commitBrushSelection(
        event: PlotEvent.BRUSH | PlotEvent.BRUSH_X | PlotEvent.BRUSH_Y,
        activeBrushes: Map<string, [number, number, number, number]>,
        phase?: BrushPhase,
        source?: PlotEventSource,
    ): void {
        if (activeBrushes.size === 0) {
            this._selectedMarkDatums = new Set();
            this._selectedFeatureIds = new Set();
            this._selectionOrigin = null;
        } else {
            this.resolveSelectionFromRects(activeBrushes);
        }
        this.renderSelection();
        this.events.emit(event, {
            ...this.selectionEventData(),
            extent: null,
            ...(phase ? { phase } : {}),
            ...(source ? { source } : {}),
        });
    }

    /**
     * Resolves whether this plot should use bijective or aggregated selection projection.
     *
     * @param transform Optional transform configuration for the plot.
     * @param gathersRows Whether a top-k cut gathers remaining rows into one aggregated row.
     * @returns Selection projection mode used by interaction logic.
     */
    private resolveSelectionProjection(transform: PlotTransformConfig | undefined, gathersRows: boolean = false): 'bijective' | 'aggregated' {
        if (gathersRows) return 'aggregated';
        // Rows that are the source features themselves (sort) map a selection one to one.
        if (!transform || shapeBinding(transformOf(transform).shape).oneToOne) return 'bijective';
        return 'aggregated';
    }

    /**
     * Rebuilds the selected source feature id set from the currently selected marks.
     */
    private syncSelectedFeaturesFromMarks(): void {
        const fids = new Set<AutkId>();
        this._localGroupedRowIds.clear();
        for (const datum of this._selectedMarkDatums) {
            const rowId = this._seriesByRowId && this.rowIdOf(datum);
            if (rowId !== undefined) this._localGroupedRowIds.add(rowId);
            const ids = (datum as AutkDatum).autkIds ?? [];
            for (const fid of ids) fids.add(fid);
        }
        this._selectedFeatureIds = fids;
    }

    /**
     * Rebuilds the selected mark set from the current selection state, preserving series-scoped
     * local selections when present.
     */
    private syncSelectedMarksFromFeatures(): void {
        const selectedMarks = new Set<object>();

        if (this._selectedFeatureIds.size === 0) {
            this._selectedMarkDatums = selectedMarks;
            return;
        }

        const preserveLocalSeries = this._selectionOrigin === 'local' && this._localGroupedRowIds.size > 0;

        d3.select(this._div)
            .selectAll('.autkMark')
            .each((d) => {
                if (d == null || typeof d !== 'object') return;
                if (preserveLocalSeries) {
                    const rowId = this.rowIdOf(d);
                    if (rowId !== undefined && this._localGroupedRowIds.has(rowId)) {
                        selectedMarks.add(d as object);
                    }
                    return;
                }
                const ids = (d as AutkDatum).autkIds ?? [];
                const eligible = this.externalFeaturesOf(d);
                if (ids.some(fid => eligible.has(fid))) {
                    selectedMarks.add(d as object);
                }
            });

        this._selectedMarkDatums = selectedMarks;
    }
}
