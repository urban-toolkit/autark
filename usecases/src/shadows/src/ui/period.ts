import { dateInput } from '@urban-toolkit/autk-ui/dom';
import type { AttributionRule } from '../compute-attribution';
import type { Controls } from './controls';
import { TIME_RE, type ShadowsView } from './view';

export function bindPeriod(controls: Controls, view: ShadowsView) {
    const { periodPreset, days, windowPreset, startTime, hours, metric, metricButtons, attributionRule } = controls;
    const dateControl = dateInput(view, 'date', { label: 'Start date' });
    const startDate = dateControl.input;
    startDate.className = 'dock-input';
    startDate.id = 'startDate';
    document.querySelector('#startDate')!.replaceWith(startDate);
    // Period & time-of-day presets
    const PERIOD_PRESETS: Record<string, { date: string; days: number }> = {
        'solstice-summer': { date: '2024-06-21', days: 1 },
        'equinox-autumn': { date: '2024-09-22', days: 1 },
        'solstice-winter': { date: '2024-12-21', days: 1 },
        'equinox-spring': { date: '2024-03-20', days: 1 },
        'season-spring': { date: '2024-03-20', days: 90 },
        'season-summer': { date: '2024-06-21', days: 90 },
        'season-autumn': { date: '2024-09-22', days: 90 },
        'season-winter': { date: '2024-12-21', days: 90 },
        'full-year': { date: '2024-01-01', days: 366 }, // 2024 is a leap year
    };
    const WINDOW_PRESETS: Record<string, { clock: string; hours: number }> = {
        morning: { clock: '08:00', hours: 4 },
        midday: { clock: '11:00', hours: 3 },
        afternoon: { clock: '13:00', hours: 4 },
        'daylight-8h': { clock: '08:00', hours: 8 },
        'full-day': { clock: '06:00', hours: 14 },
    };

    const syncInputsFromView = () => {
        const s = view.value;
        days.value = String(s.days);
        const periodMatch = Object.entries(PERIOD_PRESETS).find(
            ([, spec]) => spec.date === s.date && spec.days === s.days,
        );
        periodPreset.value = periodMatch ? periodMatch[0] : 'custom';

        startTime.value = s.time;
        hours.value = String(s.hours);
        const windowMatch = Object.entries(WINDOW_PRESETS).find(
            ([, spec]) => spec.clock === s.time && spec.hours === s.hours,
        );
        windowPreset.value = windowMatch ? windowMatch[0] : 'custom';

        metric.value = s.metric;
        metricButtons.forEach((b) => {
            const val = b.dataset.metric === 'continuous' ? 'continuous' : 'gross';
            b.setAttribute('aria-pressed', String(val === s.metric));
        });
        attributionRule.value = s.rule;
    };

    periodPreset.addEventListener('change', () => {
        const spec = PERIOD_PRESETS[periodPreset.value];
        if (!spec) return;
        view.update({ date: spec.date, days: spec.days });
    });

    windowPreset.addEventListener('change', () => {
        const spec = WINDOW_PRESETS[windowPreset.value];
        if (!spec) return;
        view.update({ time: spec.clock, hours: spec.hours });
    });

    days.addEventListener('change', () => {
        const clamped = Math.max(1, Math.min(366, Math.round(Number(days.value) || 1)));
        days.value = String(clamped);
        view.set('days', clamped);
    });
    startTime.addEventListener('change', () => {
        if (TIME_RE.test(startTime.value)) view.set('time', startTime.value);
    });
    hours.addEventListener('change', () => {
        const clamped = Math.max(1, Math.min(24, Math.round(Number(hours.value) || 1)));
        hours.value = String(clamped);
        view.set('hours', clamped);
    });

    metricButtons.forEach((btn) => {
        btn.addEventListener('click', () => {
            const val = btn.dataset.metric === 'continuous' ? 'continuous' : 'gross';
            view.set('metric', val);
        });
    });

    attributionRule.addEventListener('change', () => {
        const rule: AttributionRule = attributionRule.value === 'nearest' ? 'nearest' : 'overlap';
        view.set('rule', rule);
    });

    syncInputsFromView();
    view.onChange(syncInputsFromView);
    return { startDate };
}
