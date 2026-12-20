import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { ShadowAnalysisCharts } from '../plot';
import { MONTH_LABELS, type MonthlyShadowSample } from '../metrics';

export function bindMonthly(app: ShadowsApp, controls: Controls) {
    const { toggleWeights, weightsDrawer, monthlyStatus, areaHost, scoreHost, weightsGrid } = controls;
    const charts = new ShadowAnalysisCharts(areaHost, scoreHost);

    // The annual score changes immediately when a weight changes. The app
    // retains the sampled areas so moving a weight never schedules a GPU run.
    const currentWeights = [...app.getMonthlyWeights()];
    MONTH_LABELS.forEach((label, idx) => {
        const wrapper = document.createElement('label');
        wrapper.textContent = label;
        const input = document.createElement('input');
        input.type = 'number';
        input.min = '-1';
        input.max = '1';
        input.step = '0.25';
        input.value = String(currentWeights[idx]);
        input.addEventListener('change', () => {
            currentWeights[idx] = Math.max(-1, Math.min(1, Number(input.value) || 0));
            input.value = String(currentWeights[idx]);
            app.setMonthlyWeights(currentWeights);
        });
        wrapper.appendChild(input);
        weightsGrid.appendChild(wrapper);
    });

    toggleWeights.addEventListener('click', () => {
        const open = weightsDrawer.hidden;
        weightsDrawer.hidden = !open;
        toggleWeights.setAttribute('aria-pressed', String(open));
    });

    const monthlyPrompt = monthlyStatus.textContent;

    function render(samples: MonthlyShadowSample[], totalScore: number) {
        charts.update(samples);
        const sign = totalScore >= 0 ? '+' : '−';
        monthlyStatus.textContent = `Annual net score: ${sign}${Math.abs(totalScore / 10_000).toFixed(2)} signed ha.`;
    }

    // Edits invalidate the old profile even if the panel is currently closed.
    function clear() {
        charts.destroy();
        monthlyStatus.textContent = monthlyPrompt;
    }
    return { render, clear };
}
