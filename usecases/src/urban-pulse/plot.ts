import { AutkPlot, PlotEvent, type BrushExtent } from '@urban-toolkit/autk-plot';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import { DATASET_ACCENT_HEX, RESOLUTION_ORDER } from './config';
import type { PulseResolution } from './config';
import type { PulseRecord } from './data';
import type { InteractionSource } from './app';
import {
    buildBeatCollection,
    ensureBeatPlotRegistered,
    URBAN_PULSE_BEAT_PLOT_TYPE,
} from './beat-plot';
import type { BeatRowMeta, BeatType } from './beat-plot';
import { ensureSimilarityPlotRegistered, SIMILARITY_PLOT_TYPE } from './similarity-plot';
import { buildRankCollection, IndexLookup } from './selection';
import { buildSimilarityCollection } from './similarity';
import type { SimilaritySearchResult } from './similarity';

export interface UrbanPulsePlotCallbacks {
    onRankSelection: (
        pulseIds: string[],
        resolution: PulseResolution,
        brushActive: boolean,
        committedExtent?: BrushExtent | null,
    ) => void;
    onHover: (pulseId: string | undefined, source: InteractionSource) => void;
    onBeatClick: (pulseId: string, resolution: PulseResolution, bin: number) => void;
    onSimilaritySelection: (pulseIds: string[], brushActive: boolean, committedExtent?: BrushExtent | null) => void;
}

export interface UrbanPulsePlotHosts {
    rankHosts: Record<PulseResolution, HTMLElement>;
    beatHost: HTMLElement;
    similarityHost: HTMLElement;
}

const SHORT_AXIS_LABELS: Record<PulseResolution, string> = {
    hour: 'Hour rank',
    dayOfWeek: 'Day rank',
    month: 'Month rank',
};

const CITY_SCATTER_COLORMAP = {
    type: 'categorical' as const,
    colors: [DATASET_ACCENT_HEX.nyc, DATASET_ACCENT_HEX.sf] as const,
    domainSpec: {
        type: ColorMapDomainStrategy.USER as const,
        params: ['NYC', 'SF'],
    },
};

function rankSource(resolution: PulseResolution): InteractionSource {
    return `rank:${resolution}`;
}

function normalizedBrush([x0, y0, x1, y1]: readonly number[]): BrushExtent {
    return { pixels: {}, normalized: { x: [x0, x1], y: [y0, y1] } };
}

/**
 * Coordinates the Urban Pulse Monitor plots:
 *   1. Three linked Rank scatterplots side-by-side (`hour`, `dayOfWeek`, `month`)
 *   2. Three aligned registered Beat viewer columns (`hour`, `dayOfWeek`, `month`)
 *   3. Multi-reference Similarity scatterplot (`distance` vs map reference pulse ID)
 *
 * Keeps feature-index lookups local to each plot and never echoes selection/hover back
 * into the plot that originated the interaction.
 */
export class UrbanPulsePlots {
    private readonly rankPlots = new Map<PulseResolution, AutkPlot>();
    private readonly rankLookups = new Map<PulseResolution, IndexLookup>();
    private readonly rankDataKeys = new Map<PulseResolution, string>();

    private beatPlot?: AutkPlot;
    private beatRowsMeta: BeatRowMeta[] = [];
    private beatHoverCleanup?: () => void;
    private hoveredBeatPulseId?: string;

    private similarityPlot?: AutkPlot;
    private similarityLookup = new IndexLookup([]);

    private suppressingHover = false;

    public constructor(
        private readonly hosts: UrbanPulsePlotHosts,
        private readonly callbacks: UrbanPulsePlotCallbacks,
    ) {
        ensureBeatPlotRegistered();
        ensureSimilarityPlotRegistered();
    }

    public renderRankPlots(
        pulses: readonly PulseRecord[],
        datasetLabels: ReadonlyMap<string, string>,
        selectedIds: ReadonlySet<string>,
    ): void {
        for (const resolution of RESOLUTION_ORDER) {
            const host = this.hosts.rankHosts[resolution];
            const { collection, lookup } = buildRankCollection(pulses, resolution, datasetLabels);
            const dataKey = JSON.stringify(collection);
            // Layout and tab refreshes must not replace an unchanged plot and its local brush.
            if (this.rankPlots.has(resolution) && this.rankDataKeys.get(resolution) === dataKey) continue;
            this.rankPlots.get(resolution)?.destroy();
            this.rankPlots.delete(resolution);
            host.replaceChildren();
            this.rankDataKeys.set(resolution, dataKey);
            this.rankLookups.set(resolution, lookup);
            if (collection.features.length === 0) continue;

            const height = 270;

            const plot = new AutkPlot(host, {
                type: 'scatterplot',
                collection,
                attributes: {
                    axis: ['resolutionRank', 'overallRank'],
                    color: 'dataset',
                },
                style: {
                    colorMap: CITY_SCATTER_COLORMAP,
                },
                labels: {
                    title: ' ',
                    axis: [SHORT_AXIS_LABELS[resolution], resolution === 'hour' ? 'Overall rank' : ''],
                },
                width: 'auto',
                preserveBrushOnResize: true,
                height,
                margins: {
                    top: 12,
                    right: 10,
                    bottom: 34,
                    left: resolution === 'hour' ? 40 : 26,
                },
                events: [PlotEvent.BRUSH, PlotEvent.HOVER],
            });

            plot.setSelection(plot.getFeatureIndex().idsAt(lookup.idsToIndices(selectedIds)));

            plot.events.on(PlotEvent.BRUSH, ({ selection, extent, phase }) => {
                const currentLookup = this.rankLookups.get(resolution);
                if (!currentLookup) return;
                this.callbacks.onRankSelection(
                    currentLookup.indicesToIds(plot.getFeatureIndex().positionsOf(selection)),
                    resolution,
                    extent !== null,
                    phase === 'end' ? extent : undefined,
                );
            });
            plot.events.on(PlotEvent.HOVER, ({ selection }) => {
                if (this.suppressingHover) return;
                const currentLookup = this.rankLookups.get(resolution);
                if (!currentLookup) return;
                const ids = currentLookup.indicesToIds(plot.getFeatureIndex().positionsOf(selection));
                this.callbacks.onHover(ids[0], rankSource(resolution));
            });

            this.rankPlots.set(resolution, plot);
        }
    }

    public setRankBrushExtent(
        resolution: PulseResolution,
        extent: { x: [number, number]; y: [number, number] } | null,
    ): string[] {
        const plot = this.rankPlots.get(resolution);
        const lookup = this.rankLookups.get(resolution);
        if (!plot || !lookup) return [];
        plot.setBrushExtent(extent ? { pixels: extent } : null);
        return lookup.indicesToIds(plot.getFeatureIndex().positionsOf(plot.selection));
    }

    public renderBeatPlot(
        pulses: readonly PulseRecord[],
        resolution: PulseResolution,
        activeBin: number,
        options: {
            useRawValues: boolean;
            searchReferenceIds?: ReadonlySet<string>;
            beatType?: BeatType;
            distanceByPulseId?: ReadonlyMap<string, number>;
        },
    ): { hasRawValues: boolean } {
        const host = this.hosts.beatHost;
        this.beatHoverCleanup?.();
        this.beatHoverCleanup = undefined;
        this.hoveredBeatPulseId = undefined;
        this.beatPlot?.destroy();
        this.beatPlot = undefined;
        host.replaceChildren();
        this.beatRowsMeta = [];

        if (pulses.length === 0) {
            return { hasRawValues: false };
        }

        const { collection, rowsMeta, hasRawValues } = buildBeatCollection(
            pulses,
            resolution,
            activeBin,
            options,
        );
        this.beatRowsMeta = rowsMeta;

        const width = Math.max(300, host.clientWidth || 460);
        const height = Math.max(166, 26 + pulses.length * 118);

        this.beatPlot = new AutkPlot(host, {
            type: 'registered',
            plot: URBAN_PULSE_BEAT_PLOT_TYPE,
            collection,
            attributes: { axis: ['bin', 'value'] },
            labels: { title: ' ' },
            width,
            height,
            margins: { top: 8, right: 10, bottom: 8, left: 6 },
            events: [PlotEvent.CLICK],
        });

        this.beatPlot.events.on(PlotEvent.CLICK, ({ selection }) => {
            const firstIdx = this.beatPlot?.getFeatureIndex().positionsOf(selection)[0];
            if (firstIdx === undefined) return;
            const meta = this.beatRowsMeta[firstIdx];
            if (meta) {
                this.callbacks.onBeatClick(meta.pulseId, resolution, meta.bin);
            }
        });

        const updateBeatHover = (nextPulseId: string | undefined): void => {
            if (nextPulseId === this.hoveredBeatPulseId) return;
            this.hoveredBeatPulseId = nextPulseId;
            this.setBeatRowHover(nextPulseId);
            if (!this.suppressingHover) {
                this.callbacks.onHover(nextPulseId, 'beat');
            }
        };

        const onPointerMove = (event: PointerEvent): void => {
            const rows = host.querySelectorAll<SVGElement>('.up-beat-row');
            let hitPulseId: string | undefined;
            for (const row of rows) {
                const rect = row.getBoundingClientRect();
                if (
                    event.clientX >= rect.left
                    && event.clientX <= rect.right
                    && event.clientY >= rect.top
                    && event.clientY <= rect.bottom
                ) {
                    hitPulseId = row.dataset.pulseId;
                    break;
                }
            }
            updateBeatHover(hitPulseId);
        };

        const onPointerLeave = (): void => {
            updateBeatHover(undefined);
        };

        host.addEventListener('pointermove', onPointerMove);
        host.addEventListener('pointerleave', onPointerLeave);
        this.beatHoverCleanup = () => {
            host.removeEventListener('pointermove', onPointerMove);
            host.removeEventListener('pointerleave', onPointerLeave);
        };

        return { hasRawValues };
    }

    private setBeatRowHover(pulseId: string | undefined): void {
        const rows = this.hosts.beatHost.querySelectorAll<SVGElement>('.up-beat-row');
        for (const row of rows) {
            if (pulseId && row.dataset.pulseId === pulseId) {
                row.dataset.hovered = 'true';
            } else {
                delete row.dataset.hovered;
            }
        }
    }

    public renderSimilarityPlot(
        result: SimilaritySearchResult | undefined,
        selectedIds: ReadonlySet<string>,
    ): void {
        this.similarityPlot?.destroy();
        this.hosts.similarityHost.replaceChildren();
        this.similarityLookup = new IndexLookup([]);

        const { collection, lookup } = result
            ? buildSimilarityCollection(result)
            : {
                collection: { type: 'FeatureCollection' as const, features: [] },
                lookup: new IndexLookup([]),
            };
        this.similarityLookup = lookup;

        const height = 270;

        this.similarityPlot = new AutkPlot(this.hosts.similarityHost, {
            type: 'registered',
            plot: SIMILARITY_PLOT_TYPE,
            scales: { y: { domain: result?.references.map(pulse => pulse.id) ?? [] } },
            collection,
            attributes: {
                axis: ['distance', 'referenceId', 'name'],
                color: 'dataset',
            },
            style: {
                colorMap: CITY_SCATTER_COLORMAP,
            },
            labels: {
                title: ' ',
                axis: ['Beat distance (Euclidean)', 'Reference pulse ID'],
            },
            width: 'auto',
            preserveBrushOnResize: true,
            height,
            margins: { top: 12, right: 14, bottom: 42, left: 86 },
            events: [PlotEvent.CLICK, PlotEvent.BRUSH, PlotEvent.HOVER],
        });

        this.similarityPlot.setSelection(this.similarityPlot.getFeatureIndex().idsAt(this.similarityLookup.idsToIndices(selectedIds)));

        this.similarityPlot.events.on(PlotEvent.CLICK, ({ selection }) => {
            this.callbacks.onSimilaritySelection(this.similarityLookup.indicesToIds(this.similarityPlot!.getFeatureIndex().positionsOf(selection)), selection.length > 0, null);
        });
        this.similarityPlot.events.on(PlotEvent.BRUSH, ({ selection, extent, phase }) => {
            this.callbacks.onSimilaritySelection(
                this.similarityLookup.indicesToIds(this.similarityPlot!.getFeatureIndex().positionsOf(selection)),
                extent !== null,
                phase === 'end' ? extent : undefined,
            );
        });
        this.similarityPlot.events.on(PlotEvent.HOVER, ({ selection }) => {
            if (this.suppressingHover) return;
            const ids = this.similarityLookup.indicesToIds(this.similarityPlot!.getFeatureIndex().positionsOf(selection));
            this.callbacks.onHover(ids[0], 'similarity');
        });
    }

    public setSimilarityBrushExtent(
        extent: { x: [number, number]; y: [number, number] } | null,
    ): string[] {
        if (!this.similarityPlot) return [];
        this.similarityPlot.setBrushExtent(extent ? { pixels: extent } : null);
        return this.similarityLookup.indicesToIds(this.similarityPlot.getFeatureIndex().positionsOf(this.similarityPlot.selection));
    }

    public restoreRankBrush(resolution: PulseResolution, box: readonly number[], ids: ReadonlySet<string>): void {
        const lookup = this.rankLookups.get(resolution);
        const plot = this.rankPlots.get(resolution);
        if (plot && lookup) {
            plot.setBrushExtent(normalizedBrush(box), { selection: plot.getFeatureIndex().idsAt(lookup.idsToIndices(ids)) });
        }
    }

    public restoreSimilarityBrush(box: readonly number[], ids: ReadonlySet<string>): void {
        this.similarityPlot?.setBrushExtent(normalizedBrush(box), {
            selection: this.similarityPlot.getFeatureIndex().idsAt(this.similarityLookup.idsToIndices(ids)),
        });
    }

    public setOverviewSelection(selectedIds: ReadonlySet<string>, source?: InteractionSource, clearBrushes = false): void {
        for (const resolution of RESOLUTION_ORDER) {
            if (source === rankSource(resolution)) continue;
            const plot = this.rankPlots.get(resolution);
            const lookup = this.rankLookups.get(resolution);
            if (plot && lookup) {
                const selection = plot.getFeatureIndex().idsAt(lookup.idsToIndices(selectedIds));
                const current = new Set(plot.selection);
                if (clearBrushes || current.size !== selection.length || selection.some(index => !current.has(index))) {
                    plot.setSelection(selection);
                }
            }
        }
    }

    public setSelection(selectedIds: ReadonlySet<string>, source?: InteractionSource): void {
        if (source !== 'similarity') {
            this.similarityPlot?.setSelection(this.similarityPlot.getFeatureIndex().idsAt(this.similarityLookup.idsToIndices(selectedIds)));
        }
    }

    public setHover(pulseId: string | undefined, source?: InteractionSource): void {
        this.suppressingHover = true;
        try {
            const ids = pulseId ? [pulseId] : [];
            for (const resolution of RESOLUTION_ORDER) {
                if (source === 'similarity' || source === rankSource(resolution)) continue;
                const plot = this.rankPlots.get(resolution);
                const lookup = this.rankLookups.get(resolution);
                if (plot && lookup) {
                    plot.setHover(plot.getFeatureIndex().idsAt(lookup.idsToIndices(ids)));
                }
            }
            if (source !== 'similarity') {
                this.similarityPlot?.setHover(this.similarityPlot.getFeatureIndex().idsAt(this.similarityLookup.idsToIndices(ids)));
            }
            if (source !== 'beat') {
                this.hoveredBeatPulseId = pulseId;
                this.setBeatRowHover(pulseId);
            }
        } finally {
            this.suppressingHover = false;
        }
    }

    public destroy(): void {
        for (const plot of this.rankPlots.values()) plot.destroy();
        this.rankPlots.clear();
        this.rankDataKeys.clear();
        this.rankLookups.clear();
        this.beatHoverCleanup?.();
        this.beatHoverCleanup = undefined;
        this.beatPlot?.destroy();
        this.similarityPlot?.destroy();
    }
}
