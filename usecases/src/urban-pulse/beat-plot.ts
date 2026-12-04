import type { FeatureCollection } from 'geojson';
import {
    hasRegisteredPlot,
    registerPlot,
} from '@urban-toolkit/autk-plot';
import type { AutkDatum, PlotDefinition } from '@urban-toolkit/autk-plot';
import { DATASET_ACCENT_HEX, formatBinLabel, RESOLUTION_BIN_COUNT } from './config';
import type { PulseResolution } from './config';
import type { PulseRecord } from './data';
import type { SimilaritySearchResult } from './similarity';

export const URBAN_PULSE_BEAT_PLOT_TYPE = 'urban-pulse-beats';

export type BeatState = 'sig' | 'max' | 'none' | 'missing';
export type BeatType = 'function' | 'significant' | 'maxima';
export type BeatSortOrder = 'rank' | 'similarity' | 'same-city' | 'other-city';

function compareByRank(a: PulseRecord, b: PulseRecord): number {
    return b.overallRank - a.overallRank || a.id.localeCompare(b.id);
}

/**
 * Sorts visible beat pulses by overall rank or similarity order.
 *
 * When a similarity search is active and a similarity-based mode is chosen:
 * - Multiple references group pulses by their assigned reference element first (in reference ID order).
 * - Within each reference group, the reference pulse itself appears first, followed by matches ordered by
 *   optional city preference (`same-city` or `other-city` relative to the assigned reference) and Euclidean distance.
 * - Unmatched/incomparable pulses appear at the end in rank order.
 */
export function sortBeatPulses(
    pulses: readonly PulseRecord[],
    sortOrder: BeatSortOrder,
    similarityResult?: SimilaritySearchResult,
): PulseRecord[] {
    if (sortOrder === 'rank' || !similarityResult || similarityResult.references.length === 0) {
        return [...pulses].sort(compareByRank);
    }

    const referenceOrder = new Map<string, number>();
    const referenceCity = new Map<string, string>();
    similarityResult.references.forEach((ref, idx) => {
        referenceOrder.set(ref.id, idx);
        referenceCity.set(ref.id, ref.datasetId);
    });

    const matchByPulseId = new Map(similarityResult.matches.map((match) => [match.pulse.id, match]));

    interface SortKey {
        hasSimilarity: number;
        refRank: number;
        isReference: number;
        cityBucket: number;
        distance: number;
    }

    const keyFor = (pulse: PulseRecord): SortKey => {
        const refIdx = referenceOrder.get(pulse.id);
        if (refIdx !== undefined) {
            return { hasSimilarity: 0, refRank: refIdx, isReference: 0, cityBucket: 0, distance: 0 };
        }
        const match = matchByPulseId.get(pulse.id);
        if (!match) {
            return { hasSimilarity: 1, refRank: Number.MAX_SAFE_INTEGER, isReference: 1, cityBucket: 2, distance: Number.POSITIVE_INFINITY };
        }
        const assignedRefRank = referenceOrder.get(match.referenceId) ?? Number.MAX_SAFE_INTEGER;
        const sameCity = pulse.datasetId === referenceCity.get(match.referenceId);
        const cityBucket = sortOrder === 'same-city'
            ? (sameCity ? 0 : 1)
            : sortOrder === 'other-city'
                ? (sameCity ? 1 : 0)
                : 0;
        return {
            hasSimilarity: 0,
            refRank: assignedRefRank,
            isReference: 1,
            cityBucket,
            distance: match.distance,
        };
    };

    const keys = new Map(pulses.map((pulse) => [pulse.id, keyFor(pulse)]));

    return [...pulses].sort((a, b) => {
        const ka = keys.get(a.id)!;
        const kb = keys.get(b.id)!;
        return (ka.hasSimilarity - kb.hasSimilarity)
            || (ka.refRank - kb.refRank)
            || (ka.isReference - kb.isReference)
            || (ka.cityBucket - kb.cityBucket)
            || (ka.distance - kb.distance)
            || compareByRank(a, b);
    });
}

/** Show selected pulses only, then AND the active exact-state time filters without changing selection. */
export function visibleBeatPulses(
    pulses: readonly PulseRecord[],
    selectedIds: ReadonlySet<string>,
    resolution: PulseResolution,
    filters: ReadonlyMap<number, BeatState>,
    sortOrder: BeatSortOrder = 'rank',
    similarityResult?: SimilaritySearchResult,
): PulseRecord[] {
    const filtered = pulses.filter(pulse => {
        if (!selectedIds.has(pulse.id)) return false;
        const beats = pulse.beats[resolution];
        return [...filters].every(([bin, expected]) => {
            if (!beats) return false;
            const actual = beats.sigMaxTime[bin] === 1 ? 'sig' : beats.maxTime[bin] === 1 ? 'max' : 'none';
            return actual === expected;
        });
    });
    return sortBeatPulses(filtered, sortOrder, similarityResult);
}

export interface BeatRowMeta {
    pulseId: string;
    datasetId: string;
    pulseName: string;
    bin: number;
    binLabel: string;
    beatState: BeatState;
    value: number | null;
}

export interface BeatCollectionResult {
    collection: FeatureCollection<null>;
    rowsMeta: BeatRowMeta[];
    hasRawValues: boolean;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// Neutral grayscale circle palette so beat states stay distinct from NYC red and SF green:
// dark charcoal = significant max, medium gray = local max, white = not a max.
const SIG_MAX_FILL = '#2f3540';
const SIG_MAX_STROKE = '#1f242d';
const LOCAL_MAX_FILL = '#9aa3b0';
const LOCAL_MAX_STROKE = '#6b7280';
const NO_MAX_FILL = '#ffffff';
const NO_MAX_STROKE = '#c4cad3';
const MISSING_STROKE = '#bf4225';

function svgEl<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) {
        el.setAttribute(key, String(value));
    }
    return el;
}

function circlePath(cx: number, cy: number, r: number): string {
    return `M${(cx - r).toFixed(2)},${cy.toFixed(2)} A${r},${r} 0 1,0 ${(cx + r).toFixed(2)},${cy.toFixed(2)} A${r},${r} 0 1,0 ${(cx - r).toFixed(2)},${cy.toFixed(2)} Z`;
}

function beatSymbolPath(state: BeatState, cx: number, cy: number, maxRadius: number): string {
    if (state === 'missing') {
        const r = Math.min(5.2, maxRadius * 0.72);
        return `M${(cx - r).toFixed(2)},${(cy - r).toFixed(2)} L${(cx + r).toFixed(2)},${(cy + r).toFixed(2)} M${(cx + r).toFixed(2)},${(cy - r).toFixed(2)} L${(cx - r).toFixed(2)},${(cy + r).toFixed(2)}`;
    }
    const r = state === 'sig'
        ? maxRadius
        : state === 'max'
            ? maxRadius * 0.93
            : maxRadius * 0.85;
    return circlePath(cx, cy, r);
}

function beatStateLabel(state: BeatState): string {
    switch (state) {
        case 'sig':
            return 'Significant maximum';
        case 'max':
            return 'Local maximum';
        case 'none':
            return 'Not a maximum';
        case 'missing':
            return 'Missing data';
    }
}

function datasetAccentColor(datasetId: string): string {
    return datasetId === 'sf' ? DATASET_ACCENT_HEX.sf : DATASET_ACCENT_HEX.nyc;
}

export function buildBeatCollection(
    pulses: readonly PulseRecord[],
    resolution: PulseResolution,
    activeBin: number,
    options: {
        useRawValues?: boolean;
        searchReferenceIds?: ReadonlySet<string>;
        beatType?: BeatType;
        distanceByPulseId?: ReadonlyMap<string, number>;
    } = {},
): BeatCollectionResult {
    const binCount = RESOLUTION_BIN_COUNT[resolution];
    const beatType = options.beatType ?? 'function';
    const useRaw = beatType === 'function' && Boolean(options.useRawValues);
    const hasRawValues = pulses.some((pulse) => Boolean(pulse.beats[resolution]?.rawFn));

    const features: FeatureCollection<null>['features'] = [];
    const rowsMeta: BeatRowMeta[] = [];

    pulses.forEach((pulse, pulseRow) => {
        const beats = pulse.beats[resolution];
        const rawSeries = useRaw && beats?.rawFn ? beats.rawFn : undefined;
        const series = beatType === 'significant' ? beats?.sigMaxTime
            : beatType === 'maxima' ? beats?.maxTime : rawSeries ?? beats?.fn;
        const maxValue = series && series.length > 0
            ? Math.max(...series, rawSeries ? 1e-6 : 1)
            : 1;
        const distance = options.distanceByPulseId?.get(pulse.id);

        for (let bin = 0; bin < binCount; bin++) {
            const binLabel = formatBinLabel(resolution, bin);
            let beatState: BeatState = 'missing';
            let value: number | null = null;

            if (beats && series) {
                value = series[bin];
                beatState = beats.sigMaxTime[bin] === 1
                    ? 'sig'
                    : beats.maxTime[bin] === 1
                        ? 'max'
                        : 'none';
            }

            const index = features.length;
            rowsMeta.push({
                pulseId: pulse.id,
                datasetId: pulse.datasetId,
                pulseName: pulse.name,
                bin,
                binLabel,
                beatState,
                value,
            });

            features.push({
                type: 'Feature',
                id: index,
                geometry: null,
                properties: {
                    pulseId: pulse.id,
                    datasetId: pulse.datasetId,
                    pulseName: pulse.name,
                    pulseRow,
                    pulseCount: pulses.length,
                    resolution,
                    bin,
                    binLabel,
                    binCount,
                    activeBin,
                    value: value ?? 0,
                    isMissing: beatState === 'missing',
                    maxValue,
                    beatState,
                    isRaw: Boolean(rawSeries),
                    isReference: options.searchReferenceIds?.has(pulse.id) ?? false,
                    beatType,
                    distance: distance ?? -1,
                },
            });
        }
    });

    return {
        collection: { type: 'FeatureCollection', features },
        rowsMeta,
        hasRawValues,
    };
}

function datumNumber(row: AutkDatum, key: string, fallback: number): number {
    const props = (row as Record<string, unknown>).properties as Record<string, unknown> | undefined;
    const raw = props?.[key] ?? (row as Record<string, unknown>)[key];
    return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
}

function datumString(row: AutkDatum, key: string, fallback = ''): string {
    const props = (row as Record<string, unknown>).properties as Record<string, unknown> | undefined;
    const raw = props?.[key] ?? (row as Record<string, unknown>)[key];
    return typeof raw === 'string' ? raw : fallback;
}

function datumBool(row: AutkDatum, key: string): boolean {
    const props = (row as Record<string, unknown>).properties as Record<string, unknown> | undefined;
    const raw = props?.[key] ?? (row as Record<string, unknown>)[key];
    return Boolean(raw);
}

/**
 * App-local registered AutkPlot definition matching the Urban Pulse paper's Pulse Beats
 * design (Fig. 1 & Fig. 6): full-width rows with a shared top time axis, each stacking a
 * Function Beat (Bf) line plot directly above a linear strip of green/light-green/white
 * beat circles (Bs & Bm). Only the beat circles carry `.autkMark`.
 */
export const BEAT_PLOT_DEFINITION: PlotDefinition = {
    name: URBAN_PULSE_BEAT_PLOT_TYPE,
    label: 'Urban Pulse Beats',
    highlight: 'boolean',
    topK: false,
    defaults: {
        margins: { top: 22, right: 16, bottom: 10, left: 10 },
    },
    baseColor: () => (row: AutkDatum) => {
        const state = datumString(row, 'beatState', 'none') as BeatState;
        if (state === 'sig') return SIG_MAX_FILL;
        if (state === 'max') return LOCAL_MAX_FILL;
        if (state === 'missing') return MISSING_STROKE;
        return NO_MAX_FILL;
    },
    draw({ group, rows, width, height }) {
        const root = group.node();
        if (!root || rows.length === 0) return;

        const binCount = Math.max(1, datumNumber(rows[0], 'binCount', 24));
        const pulseCount = Math.max(1, datumNumber(rows[0], 'pulseCount', 1));
        const activeBin = datumNumber(rows[0], 'activeBin', -1);
        const headerAxisH = 0;
        const leftGutter = 34; // Space for Y-axis ticks (0 / max)
        const rightPad = 12;
        const plotW = Math.max(60, width - leftGutter - rightPad);

        const xForBin = (bin: number): number => (
            binCount <= 1 ? leftGutter + plotW / 2 : leftGutter + (bin / (binCount - 1)) * plotW
        );
        const stepX = binCount <= 1 ? plotW : plotW / (binCount - 1);

        const rowGap = 12;
        const availH = Math.max(104, height - headerAxisH);
        const rowH = Math.max(104, (availH - rowGap * Math.max(0, pulseCount - 1)) / pulseCount);

        const backdrop = svgEl('g', { class: 'up-beat-backdrop' });

        // Group rows by pulseRow.
        const byPulse = new Map<number, AutkDatum[]>();
        for (const row of rows) {
            const pRow = datumNumber(row, 'pulseRow', 0);
            const list = byPulse.get(pRow);
            if (list) list.push(row);
            else byPulse.set(pRow, [row]);

        }

        // Period labels and filter dots live in the single shared HTML header above this plot.

        const circleRadius = Math.min(8, Math.max(5.8, stepX * 0.39));
        const circleYForRow = (pRow: number): number => headerAxisH + pRow * (rowH + rowGap) + rowH - 14;

        for (const [pRow, pulseRows] of byPulse.entries()) {
            pulseRows.sort((a, b) => datumNumber(a, 'bin', 0) - datumNumber(b, 'bin', 0));
            const topY = headerAxisH + pRow * (rowH + rowGap);
            const labelY = topY + 14;
            const lineTop = topY + 22;
            const lineBottom = topY + rowH - 30;
            const circleY = circleYForRow(pRow);

            const first = pulseRows[0];
            const datasetId = datumString(first, 'datasetId', 'nyc');
            const pulseName = datumString(first, 'pulseName', 'Pulse');
            const isReference = datumBool(first, 'isReference');
            const isRaw = datumBool(first, 'isRaw');
            const distance = datumNumber(first, 'distance', -1);
            const maxVal = Math.max(1e-6, datumNumber(first, 'maxValue', 1));
            const cityColor = datasetAccentColor(datasetId);

            // Subtle card frame per pulse row.
            backdrop.appendChild(svgEl('rect', {
                x: 0,
                y: topY,
                width,
                height: rowH,
                rx: 6,
                class: 'up-beat-row',
                'data-pulse-id': datumString(first, 'pulseId'),
                fill: isReference ? 'rgba(52, 81, 178, 0.03)' : '#fafafb',
                stroke: isReference ? 'rgba(52, 81, 178, 0.35)' : '#e6e7ea',
                'stroke-width': 1,
            }));

            // Left city accent bar.
            backdrop.appendChild(svgEl('rect', {
                x: 0,
                y: topY,
                width: 3.5,
                height: rowH,
                rx: 2,
                fill: cityColor,
            }));

            // Pulse title & metadata.
            const titleText = svgEl('text', {
                x: leftGutter,
                y: labelY,
                fill: '#2c2c32',
                'font-size': 11,
                'font-weight': 600,
                'font-family': 'system-ui, -apple-system, sans-serif',
            });
            const badgeSuffix = isReference
                ? ' · Reference'
                : distance >= 0
                    ? ` · d = ${distance.toFixed(2)}`
                    : '';
            titleText.textContent = `${datasetId.toUpperCase()} · ${pulseName}${badgeSuffix}`;
            backdrop.appendChild(titleText);

            // Mini Y-axis ticks for Function Beat (Bf).
            const maxTick = svgEl('text', {
                x: leftGutter - 5,
                y: lineTop + 4,
                'text-anchor': 'end',
                fill: '#8a8a93',
                'font-size': 9,
                'font-family': 'system-ui, -apple-system, sans-serif',
            });
            maxTick.textContent = isRaw ? String(Math.round(maxVal)) : '1.0';
            backdrop.appendChild(maxTick);

            const zeroTick = svgEl('text', {
                x: leftGutter - 5,
                y: lineBottom + 2,
                'text-anchor': 'end',
                fill: '#8a8a93',
                'font-size': 9,
                'font-family': 'system-ui, -apple-system, sans-serif',
            });
            zeroTick.textContent = '0';
            backdrop.appendChild(zeroTick);

            // Function Beat baseline.
            backdrop.appendChild(svgEl('line', {
                x1: leftGutter,
                x2: leftGutter + plotW,
                y1: lineBottom,
                y2: lineBottom,
                stroke: '#e2e4e8',
                'stroke-width': 1,
            }));

            // Function Beat (Bf) line + soft area fill.
            let lineD = '';
            let areaD = '';
            let segmentOpen = false;
            let segStartX = leftGutter;
            let lastX = leftGutter;

            for (const row of pulseRows) {
                const missing = datumBool(row, 'isMissing');
                if (missing) {
                    if (segmentOpen) {
                        areaD += `L${lastX.toFixed(1)},${lineBottom.toFixed(1)} L${segStartX.toFixed(1)},${lineBottom.toFixed(1)} Z `;
                        segmentOpen = false;
                    }
                    continue;
                }
                const bin = datumNumber(row, 'bin', 0);
                const val = datumNumber(row, 'value', 0);
                const norm = Math.max(0, Math.min(1, val / maxVal));
                const x = xForBin(bin);
                const y = lineBottom - norm * Math.max(10, lineBottom - lineTop);
                if (!segmentOpen) {
                    segStartX = x;
                    lineD += `M${x.toFixed(1)},${y.toFixed(1)} `;
                    areaD += `M${x.toFixed(1)},${y.toFixed(1)} `;
                    segmentOpen = true;
                } else {
                    const segment = datumString(first, 'beatType', 'function') === 'function'
                        ? `L${x.toFixed(1)},${y.toFixed(1)} `
                        : `H${x.toFixed(1)} V${y.toFixed(1)} `;
                    lineD += segment;
                    areaD += segment;
                }
                lastX = x;
            }
            if (segmentOpen) {
                areaD += `L${lastX.toFixed(1)},${lineBottom.toFixed(1)} L${segStartX.toFixed(1)},${lineBottom.toFixed(1)} Z`;
            }

            if (areaD.trim()) {
                backdrop.appendChild(svgEl('path', {
                    d: areaD.trim(),
                    fill: cityColor,
                    'fill-opacity': 0.08,
                }));
            }
            if (lineD.trim()) {
                backdrop.appendChild(svgEl('path', {
                    d: lineD.trim(),
                    fill: 'none',
                    stroke: '#4b5563',
                    'stroke-width': 1.5,
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round',
                }));
            }

            // Subtle connector rail behind the aligned beat circles.
            backdrop.appendChild(svgEl('line', {
                x1: leftGutter,
                x2: leftGutter + plotW,
                y1: circleY,
                y2: circleY,
                stroke: '#e5e7eb',
                'stroke-width': 1,
            }));
        }

        // One continuous vertical highlight from the top time marker down to the bottom of the
        // last pulse row, layered over the timelines and strictly below the beat circles.
        if (activeBin >= 0 && activeBin < binCount) {
            const activeX = xForBin(activeBin);
            const colW = Math.max(circleRadius * 2.5, Math.min(28, stepX * 0.85));
            const lastRowBottom = headerAxisH + pulseCount * rowH + Math.max(0, pulseCount - 1) * rowGap;
            backdrop.appendChild(svgEl('rect', {
                x: activeX - colW / 2,
                y: 0,
                width: colW,
                height: Math.max(0, lastRowBottom),
                rx: 5,
                fill: 'rgba(107, 114, 128, 0.14)',
                stroke: 'rgba(107, 114, 128, 0.28)',
                'stroke-width': 1,
                'pointer-events': 'none',
            }));
        }

        root.appendChild(backdrop);

        // Selectable beat circles bound 1-to-1 to rendered rows (`autkMark`).
        const marks = group
            .selectAll<SVGPathElement, AutkDatum>('.autkMark')
            .data(rows)
            .join('path')
            .attr('class', 'autkMark')
            .attr('d', (row) => {
                const bin = datumNumber(row, 'bin', 0);
                const pRow = datumNumber(row, 'pulseRow', 0);
                const state = datumString(row, 'beatState', 'none') as BeatState;
                return beatSymbolPath(state, xForBin(bin), circleYForRow(pRow), circleRadius);
            })
            .attr('fill', (row) => {
                const state = datumString(row, 'beatState', 'none') as BeatState;
                if (state === 'sig') return SIG_MAX_FILL;
                if (state === 'max') return LOCAL_MAX_FILL;
                if (state === 'missing') return 'none';
                return NO_MAX_FILL;
            })
            .attr('stroke', (row) => {
                const state = datumString(row, 'beatState', 'none') as BeatState;
                if (state === 'sig') return SIG_MAX_STROKE;
                if (state === 'max') return LOCAL_MAX_STROKE;
                if (state === 'missing') return MISSING_STROKE;
                return NO_MAX_STROKE;
            })
            .attr('stroke-width', (row) => {
                const state = datumString(row, 'beatState', 'none') as BeatState;
                return state === 'missing' ? 1.8 : 1.25;
            })
            .style('pointer-events', 'all')
            .style('cursor', 'pointer');

        marks.each(function appendTitle(row) {
            const name = datumString(row, 'pulseName', 'Pulse');
            const binLabel = datumString(row, 'binLabel', '');
            const state = datumString(row, 'beatState', 'none') as BeatState;
            const value = datumNumber(row, 'value', 0);
            const isMissing = datumBool(row, 'isMissing');
            const title = svgEl('title', {});
            title.textContent = isMissing
                ? `${name} · ${binLabel} · ${beatStateLabel(state)}`
                : `${name} · ${binLabel} · ${beatStateLabel(state)} · f = ${value.toFixed(2)}`;
            this.appendChild(title);
        });
    },
};

export function ensureBeatPlotRegistered(): void {
    if (!hasRegisteredPlot(URBAN_PULSE_BEAT_PLOT_TYPE)) {
        registerPlot(BEAT_PLOT_DEFINITION);
    }
}
