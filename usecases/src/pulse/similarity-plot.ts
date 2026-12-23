import { hasRegisteredPlot, registerPlot } from '@urban-toolkit/autk-plot';
import type { PlotDefinition } from '@urban-toolkit/autk-plot';
import { DATASET_ACCENT_HEX } from './config';

export const SIMILARITY_PLOT_TYPE = 'urban-pulse-similarity';

/** Distance along X; one categorical row per map reference pulse, including rows with no matches. */
export const SIMILARITY_PLOT_DEFINITION: PlotDefinition = {
    name: SIMILARITY_PLOT_TYPE,
    highlight: 'boolean',
    topK: false,
    // Selection drives linked filtering, not a highlight encoding in this plot.
    markStyle: row => {
        const props = (row.properties ?? row) as Record<string, unknown>;
        return { fill: props.datasetId === 'sf' ? DATASET_ACCENT_HEX.sf : DATASET_ACCENT_HEX.nyc };
    },
    draw({ group, rows, width, height, value, color, scaleDomain }) {
        const references = scaleDomain?.('y', 'categorical') ?? [];
        const max = Math.max(1, ...rows.map(row => Number(value(row, 0))));
        const x = (distance: number) => distance / max * width;
        const y = (id: string) => (references.indexOf(id) + 0.5) / Math.max(1, references.length) * height;
        for (let tick = 0; tick <= 5; tick++) {
            const distance = max * tick / 5;
            group.append('line').attr('x1', x(distance)).attr('x2', x(distance))
                .attr('y1', 0).attr('y2', height).attr('stroke', '#e2e4e8');
            group.append('text').attr('x', x(distance)).attr('y', height + 16)
                .attr('text-anchor', 'middle').attr('font-size', 10).attr('fill', '#67676c').text(distance.toFixed(1));
        }
        for (const id of references) {
            group.append('line').attr('x1', 0).attr('x2', width)
                .attr('y1', y(id)).attr('y2', y(id)).attr('stroke', '#e2e4e8');
            group.append('text').attr('x', -9).attr('y', y(id) + 4)
                .attr('text-anchor', 'end').attr('font-size', 11).attr('fill', '#67676c').text(id);
        }
        group.append('path').attr('d', `M0,0V${height}H${width}`).attr('fill', 'none').attr('stroke', '#67676c');
        group.append('text').attr('x', width / 2).attr('y', height + 34)
            .attr('text-anchor', 'middle').attr('font-size', 11).attr('fill', '#67676c').text('Beat distance (Euclidean)');
        group.append('text').attr('transform', `translate(-72,${height / 2}) rotate(-90)`)
            .attr('text-anchor', 'middle').attr('font-size', 11).attr('fill', '#67676c').text('Reference pulse ID');
        group.selectAll('circle.autkMark').data(rows).join('circle')
            .attr('class', 'autkMark')
            .attr('r', row => (row.properties ?? row).isReference ? 5 : 4)
            .attr('stroke', row => (row.properties ?? row).isReference ? '#3c3c43' : 'none')
            .attr('stroke-width', 1)
            .attr('cx', row => x(Number(value(row, 0))))
            .attr('cy', row => y(String(value(row, 1))))
            .attr('fill', color)
            .append('title').text(row => `${String(value(row, 2))} · ${String(value(row, 1))} · d=${Number(value(row, 0)).toFixed(3)}`);
    },
};

export function ensureSimilarityPlotRegistered(): void {
    if (!hasRegisteredPlot(SIMILARITY_PLOT_TYPE)) registerPlot(SIMILARITY_PLOT_DEFINITION);
}
