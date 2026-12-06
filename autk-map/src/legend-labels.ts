/**
 * @module LegendLabels
 * Where a map legend's labels sit under its color ramp.
 */

/** One label of a legend: its text, where it sits along the ramp, and how it is anchored there. */
export interface LegendLabelPlacement {
    label: string;
    pos: number;
    anchor: 'start' | 'middle' | 'end';
}

/** Minimum horizontal slot width (px) for each swatch in a compact horizontal categorical legend. */
const MIN_COMPACT_SWATCH_WIDTH = 18;
/** Minimum horizontal gap (px) between adjacent labels in a compact horizontal categorical legend. */
const COMPACT_LABEL_GAP = 6;
/** Conservative average glyph width (px) for 12px system-ui labels when canvas measurement is unavailable. */
const ESTIMATED_CHAR_WIDTH = 7.2;

/**
 * Reports whether categorical labels fit cleanly under a single-row horizontal swatch bar
 * without colliding with neighbors.
 *
 * When this returns `false` (for long category names or many categories), the legend falls
 * back to a scrollable vertical swatch list.
 *
 * @param labels Category labels, in order.
 * @param innerWidth Width available for the swatch bar in CSS pixels.
 * @param measureTextWidth Optional text width measurement callback in CSS pixels.
 * @returns `true` when every label fits within its swatch slot with breathing room.
 */
export function fitsHorizontalCategoricalLegend(
    labels: readonly string[],
    innerWidth: number,
    measureTextWidth?: (label: string) => number,
): boolean {
    if (labels.length === 0 || innerWidth <= 0) return true;
    const swatchWidth = innerWidth / labels.length;
    if (swatchWidth < MIN_COMPACT_SWATCH_WIDTH) return false;
    const measure = measureTextWidth ?? ((label: string) => label.length * ESTIMATED_CHAR_WIDTH);
    return labels.every((label) => measure(label) + COMPACT_LABEL_GAP <= swatchWidth);
}

/**
 * Places a legend's labels under its color ramp.
 *
 * A categorical legend centers each label under its swatch. A continuous
 * legend spreads its labels evenly from the ramp's start to its end: the first
 * label starts at the start and the last ends at the end, so neither runs past
 * the legend's edge, and the labels between are centered on their places.
 *
 * @param labels The labels, in order.
 * @param innerWidth The ramp's width.
 * @param swatchWidth The width of one swatch, for a categorical legend.
 * @param isCategorical Whether the legend is categorical.
 * @returns Each label with its place along the ramp and its anchor.
 */
export function legendLabelPlacements(
    labels: string[],
    innerWidth: number,
    swatchWidth: number,
    isCategorical: boolean,
): LegendLabelPlacement[] {
    const last = labels.length - 1;
    return labels.map((label, i) => {
        if (isCategorical) return { label, pos: i * swatchWidth + swatchWidth / 2, anchor: 'middle' };
        if (last === 0) return { label, pos: 0, anchor: 'start' };
        const anchor = i === 0 ? 'start' : i === last ? 'end' : 'middle';
        return { label, pos: i * (innerWidth / last), anchor };
    });
}
