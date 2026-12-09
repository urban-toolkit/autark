import { AutkPlot } from '@urban-toolkit/autk-plot';
import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { monthlySamplesToCollection, type MonthlyShadowSample } from './engine/metrics';

/**
 * Linked AutkPlot views for monthly time-weighted shadow area (ha) and signed shadow score.
 */
export class ShadowAnalysisCharts {
    private areaPlot?: AutkPlot;
    private scorePlot?: AutkPlot;

    public constructor(
        private readonly areaHost: HTMLElement,
        private readonly scoreHost: HTMLElement,
    ) {}

    public update(samples: readonly MonthlyShadowSample[]): void {
        const collection = monthlySamplesToCollection(samples);
        const maxArea = Math.max(0.01, ...samples.map((s) => s.weightedAreaM2 / 10_000));
        const maxAbsScore = Math.max(0.01, ...samples.map((s) => Math.abs(s.score / 10_000)));
        const chartMargins = { top: 10, right: 12, bottom: 32, left: 46 };
        const chartHeight = 185;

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

    public destroy(): void {
        this.areaPlot?.destroy();
        this.scorePlot?.destroy();
        this.areaPlot = undefined;
        this.scorePlot = undefined;
    }
}
