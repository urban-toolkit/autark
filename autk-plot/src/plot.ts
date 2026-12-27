import type { PlotType, UnifiedPlotConfig } from './api';

import type { EventEmitter, AutkId, StyleChange } from '@urban-toolkit/autk-core';

import type { BrushExtent, DataBrushExtent, BrushReplayResult, PlotEventRecord } from './types-events';

import type { PlotAnnotation } from './annotations';
import type { PlotBaseInteractive } from './plot-base-interactive';
import type { ProvenanceModel } from './provenance';
import type { SelectionShares } from './types-provenance';


import {
    RegisteredPlot,
    registeredPlot,
    hasRegisteredPlot,
} from './plots';

/**
 * Unified public entrypoint for autk-plot plot creation and interaction.
 *
 * `AutkPlot` draws any registered plot (the built-in `scatterplot`, `barchart`,
 * `parallel-coordinates`, `table`, `linechart`, `heatmatrix`, `boxplot`, `sankey`, `pie`,
 * `donut`, `areachart`, `bubble`, `hexbin`, `calendar`, `waffle`, `stackedbar`, `treemap`,
 * `sunburst`, `radar`, `ecdf`, `pareto`, `chord`, `density`, `violin`, or a user plot through
 * `{ type: 'registered', plot }`) behind a single constructor and a stable API for selection and
 * event handling.
 *
 * Every plot is a definition drawn by `RegisteredPlot`; the wrapper delegates all behavior to it
 * while exposing a plot-agnostic interface.
 *
 * @example
 * const plot = new AutkPlot(plotDiv, {
 *   type: 'scatterplot',
 *   collection,
 *   attributes: { axis: ['x', 'y'] },
 *   labels: { axis: ['x', 'y'], title: 'Example' },
 *   events: [PlotEvent.CLICK],
 * });
 *
 * plot.events.on(PlotEvent.CLICK, ({ selection }) => {
 *   console.log(selection);
 * });
 */
export class AutkPlot {
    /** Plot drawing the configured definition. */
    private _plot: RegisteredPlot;
    /** Active plot type handled by this wrapper instance. */
    private _type: PlotType;

    /**
     * Creates a plot wrapper for the requested plot type.
     *
     * @param div Host HTML element where the plot should render.
     * @param config Discriminated plot configuration with a `type` field.
     * @throws If `config.type` is not supported.
     * @example
     * const plot = new AutkPlot(plotDiv, { type: 'scatterplot', collection, attributes: { axis: ['x', 'y'] } });
     */
    constructor(div: HTMLElement, config: UnifiedPlotConfig) {
        this._type = config.type;
        this._plot = this.createPlot(div, config);
    }

    /**
     * Gets the active plot type handled by this wrapper.
     * @returns Active plot type discriminator.
     */
    get type(): PlotType {
        return this._type;
    }

    /**
     * Gets the underlying plot instance.
     *
     * This is mainly useful for advanced scenarios that require direct access to the drawing
     * (its data, scales, and selection state).
     *
     * @returns The plot instance that draws the plot.
     */
    get instance(): PlotBaseInteractive {
        return this._plot;
    }

    /**
     * Gets the active selection as source feature ids.
     * @returns Selected source feature ids.
     */
    get selection(): AutkId[] {
        return this._plot.selection;
    }

    /** Select how the next touch interacts with brush surfaces. */
    setTouchMode(mode: NonNullable<UnifiedPlotConfig['touchMode']>): void {
        this._plot.setTouchMode(mode);
    }

    /**
     * Gets the provenance graph of the current draw, from source features to marks.
     *
     * @returns Provenance graph answering direct and inverse queries.
     * @example
     * plot.provenance.direct(plot.selection);
     * plot.provenance.inverse(['mark:aggregate:4']); // mark → … → features
     */
    get provenance(): ProvenanceModel {
        return this._plot.provenance;
    }

    /**
     * Gets the plot event dispatcher.
     * @returns Typed event dispatcher of the plot.
     */
    get events(): EventEmitter<PlotEventRecord<AutkId>> {
        return this._plot.events;
    }

    /** Check membership in this plot's source, including features grouped into a mark. */
    hasFeature(id: AutkId): boolean {
        return this._plot.hasFeature(id);
    }

    /** List the session IDs of the current source features. */
    getFeatureIds(): readonly AutkId[] {
        return this._plot.getFeatureIds();
    }

    /**
     * Applies a new selection to the plot as source feature ids.
     *
     * @param selection Source feature ids to highlight/select.
     * @param shares Optional series membership and coverage keyed by source
     * session ID, as sent in `PlotEventData.shares`.
     * @throws TypeError if shares are passed as an array instead of a keyed object.
     * @example
     * plot.setSelection(other.selection);
     * other.events.on('click', ({ selection, shares }) => plot.setSelection(selection, shares));
     */
    public setSelection(selection: readonly AutkId[], shares?: SelectionShares): void {
        this._plot.setSelection(selection, shares);
    }

    /**
     * Programmatically positions or clears (`null`) the plot's brush rectangle and
     * updates the selected marks inside it without emitting brush events.
     *
     * Pass only `data` and an optional `dimension` to project values through the current scales.
     * Data replay reports clipping or failure. Failure preserves the current brush and selection.
     * @param extent Data bounds, plot-local pixels, normalized coordinates, or `null` to clear.
     * @param options.selection Saved feature IDs to highlight while replaying the rectangle.
     */
    public setBrushExtent(extent: DataBrushExtent, options?: { selection?: readonly AutkId[] }): BrushReplayResult;
    public setBrushExtent(extent: BrushExtent | null, options?: { selection?: readonly AutkId[] }): void;
    public setBrushExtent(extent: BrushExtent | DataBrushExtent | null, options?: { selection?: readonly AutkId[] }): void | BrushReplayResult;
    public setBrushExtent(extent: BrushExtent | DataBrushExtent | null, options: { selection?: readonly AutkId[] } = {}): void | BrushReplayResult {
        return this._plot.setBrushExtent(extent, options);
    }

    /**
     * Temporarily highlights marks for these source features without changing the selection.
     *
     * @param selection Source feature ids to hover; an empty list clears the hover.
     * @param options.whole Light each aggregated mark (a bin, a bucket) that holds a hovered feature, instead of the
     *   feature's part of it, which is a hairline in a large bin.
     * @example
     * map.events.on(MapEvent.HOVER, ({ kind, selection }) => { if (kind === 'feature') plot.setHover(selection); });
     */
    public setHover(selection: readonly AutkId[], options?: { whole?: boolean }): void {
        this._plot.setHover(selection, options);
    }

    /**
     * Recolors marks without replacing data, brushes or selection. Does not emit STYLE_CHANGE.
     * Uses rendered row fields. Series plots own their colors and ignore these updates.
     */
    public updateStyle(changes: StyleChange): void {
        this._plot.updateStyle(changes);
    }

    /**
     * Replaces reference marks without changing the data, domains, or selection.
     * Pass an empty list to clear the overlay.
     *
     * @throws If any annotation is invalid or unsupported by the plot.
     */
    public setAnnotations(list: readonly PlotAnnotation[]): void {
        this._plot.setAnnotations(list);
    }

    /**
     * Replaces the plot's data collection and redraws in place.
     *
     * Retains surviving selected identities and clears hover on a valid replacement. If validation or drawing fails,
     * restores the previous collection, selection, and drawing before rethrowing.
     *
     * @param collection New GeoJSON feature collection to render.
     * @throws If the replacement collection is invalid for the plot's configured attributes or fails to draw.
     * @example
     * plot.updateCollection(newCollection);
     */
    public updateCollection(collection: import('geojson').FeatureCollection<import('geojson').Geometry | null>): void {
        this._plot.updateCollection(collection);
    }

    /**
     * Triggers a synchronous redraw of the plot.
     *
     * @throws Never throws.
     * @example
     * plot.draw();
     */
    public draw(): void {
        this._plot.draw();
    }

    /**
     * Stops following the host size (`width: 'auto'`) and removes the plot
     * from its host element.
     *
     * @throws Never throws.
     * @example
     * plot.destroy();
     */
    public destroy(): void {
        this._plot.destroy();
    }

    /**
     * Draws the registered definition named by the configuration: `config.plot`
     * for `{ type: 'registered' }`, or the built-in plot `config.type`.
     *
     * @param div Host HTML element where the plot should render.
     * @param config Discriminated plot configuration.
     * @returns Plot instance drawing that definition.
     * @throws If no plot is registered under the name.
     */
    private createPlot(div: HTMLElement, config: UnifiedPlotConfig): RegisteredPlot {
        switch (config.type) {
            case 'registered': {
                const { type, ...plotConfig } = config;
                void type;
                return new RegisteredPlot({ div, ...plotConfig }, registeredPlot(config.plot));
            }
            default: {
                // Built-in plots are definitions registered like user plots.
                const { type, ...plotConfig } = config;
                if (!hasRegisteredPlot(type)) throw new Error(`Unsupported plot type: ${type}`);
                return new RegisteredPlot({ div, ...plotConfig }, registeredPlot(type));
            }
        }
    }
}
