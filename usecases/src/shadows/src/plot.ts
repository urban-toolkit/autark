import { AutkPlot } from '@urban-toolkit/autk-plot';
import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { monthlySamplesToCollection, type MonthlyShadowSample } from './metrics';

/**
 * Linked AutkPlot views for monthly time-weighted shadow area (ha) and signed shadow score.
 */
export class ShadowAnalysisCharts {
    private areaPlot?: AutkPlot;
    private scorePlot?: AutkPlot;
    private heightObserver?: ResizeObserver;
    private resizeFrame = 0;

    public constructor(
        private readonly areaHost: HTMLElement,
        private readonly scoreHost: HTMLElement,
    ) {}

    public update(samples: readonly MonthlyShadowSample[]): void {
        // AutkPlot tracks width. The workspace also changes plot height when docking the inspector.
        this.stopObserving();
        let height = 0;
        const draw = () => {
            const next = this.areaHost.clientHeight;
            if (!next || next === height) return;
            height = next;
            this.draw(samples, height);
        };
        this.heightObserver = new ResizeObserver(([entry]) => {
            if (entry.contentRect.height && entry.contentRect.height !== height) {
                cancelAnimationFrame(this.resizeFrame);
                this.resizeFrame = requestAnimationFrame(draw);
            }
        });
        this.heightObserver.observe(this.areaHost);
        draw();
    }

    private draw(samples: readonly MonthlyShadowSample[], chartHeight: number): void {
        const collection = monthlySamplesToCollection(samples);
        const maxArea = Math.max(0.01, ...samples.map((s) => s.weightedAreaM2 / 10_000));
        const maxAbsScore = Math.max(0.01, ...samples.map((s) => Math.abs(s.score / 10_000)));
        const chartMargins = { top: 10, right: 12, bottom: 32, left: 46 };

        this.areaPlot?.destroy();
        this.areaHost.innerHTML = '';
        this.areaPlot = new AutkPlot(this.areaHost, {
            type: 'barchart',
            collection,
            attributes: { axis: ['month', 'weightedAreaHa'], color: 'weightedAreaHa' },
            labels: { title: ' ', axis: ['', 'ha'] },
            width: 'auto',
            height: chartHeight,
            margins: chartMargins,
            scales: { y: { domain: [0, maxArea * 1.08] } },
            ticks: { y: { count: 4 } },
            style: {
                barPadding: 0.28,
                colorMap: {
                    interpolator: ColorMapInterpolator.SEQ_BLUES,
                    domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
                },
            },
        });

        this.scorePlot?.destroy();
        this.scoreHost.innerHTML = '';
        this.scorePlot = new AutkPlot(this.scoreHost, {
            type: 'barchart',
            collection,
            attributes: { axis: ['month', 'scoreHa'], color: 'scoreHa' },
            labels: { title: ' ', axis: ['', 'signed ha'] },
            width: 'auto',
            height: chartHeight,
            margins: chartMargins,
            scales: { y: { domain: [-maxAbsScore * 1.08, maxAbsScore * 1.08] } },
            ticks: { y: { count: 5 } },
            style: {
                barPadding: 0.28,
                colorMap: {
                    interpolator: ColorMapInterpolator.DIV_RED_BLUE,
                    domainSpec: { type: ColorMapDomainStrategy.USER, params: [-maxAbsScore, 0, maxAbsScore] },
                },
            },
        });
    }

    private stopObserving(): void {
        cancelAnimationFrame(this.resizeFrame);
        this.heightObserver?.disconnect();
        this.heightObserver = undefined;
    }

    public destroy(): void {
        this.stopObserving();
        this.areaPlot?.destroy();
        this.scorePlot?.destroy();
        this.areaPlot = undefined;
        this.scorePlot = undefined;
    }
}
