import type { ShadowsApp } from '../app';
import type { Controls } from './controls';
import { ShadowAnalysisCharts } from '../plot';
import { MONTH_LABELS, type MonthlyShadowSample } from '../metrics';

export function bindMonthly(app: ShadowsApp, controls: Controls) {
    const { toggleWeights, weightsDrawer, runMonthly, monthlyStatus, areaHost, scoreHost, weightsGrid } = controls;
    const results = document.getElementById('monthlyCharts')!;
    const charts = new ShadowAnalysisCharts(areaHost, scoreHost);

    // Only the score depends on weights. Keep drafts separate from the sampled areas.
    const inputs = MONTH_LABELS.map((label, idx) => {
        const wrapper = document.createElement('label');
        wrapper.className = 'autk-field';
        wrapper.textContent = label;
        const input = document.createElement('input');
        input.type = 'number';
        input.className = 'autk-input';
        input.min = '-1';
        input.max = '1';
        input.step = 'any';
        input.required = true;
        input.value = String(app.getMonthlyWeights()[idx]);
        wrapper.appendChild(input);
        weightsGrid.appendChild(wrapper);
        return input;
    });
    function syncWeights() {
        const weights = app.getMonthlyWeights();
        const changed = inputs.some((input, i) => input.valueAsNumber !== weights[i]);
        const valid = inputs.every(input => input.validity.valid);
        controls.setReady('runMonthly', !results.hidden && changed && valid);
    }
    const events = new AbortController();
    const { signal } = events;
    weightsGrid.addEventListener('input', event => {
        const input = event.target as HTMLInputElement;
        input.setAttribute('aria-invalid', String(!input.validity.valid));
        syncWeights();
    }, { signal });
    runMonthly.addEventListener('click', () => {
        app.setMonthlyWeights(inputs.map(input => input.valueAsNumber));
        syncWeights();
        toggleWeights.focus();
    }, { signal });
    weightsDrawer.addEventListener('toggle', () => {
        if (weightsDrawer.open) weightsDrawer.scrollIntoView({ block: 'nearest' });
    }, { signal });

    function render(samples: MonthlyShadowSample[]) {
        monthlyStatus.textContent = '';
        results.hidden = false;
        charts.update(samples);
        syncWeights();
    }

    function clear() {
        results.hidden = true;
        charts.destroy();
        monthlyStatus.textContent = '';
        syncWeights();
    }
    return {
        render, clear, ready: () => !results.hidden,
        dispose() {
            events.abort();
            weightsGrid.replaceChildren();
            charts.destroy();
        },
    };
}
