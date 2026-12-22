import type { Controls } from './controls';
import type { ShadowsView } from './view';

export function bindPeriod(controls: Controls, view: ShadowsView) {
    const { periodPreset, days, windowPreset, startTime, hours, metricButtons } = controls;
    const startDate = document.querySelector<HTMLInputElement>('#startDate')!;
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

    const events = new AbortController();
    const { signal } = events;
    const fields = [startDate, days, startTime, hours];
    function commitPeriod() {
        if (!fields.every(input => input.validity.valid)) return;
        const current = view.value;
        if (current.date === startDate.value && current.time === startTime.value &&
            current.days === days.valueAsNumber && current.hours === hours.valueAsNumber) return;
        view.update({
            date: startDate.value, time: startTime.value, days: days.valueAsNumber, hours: hours.valueAsNumber,
            impact: false, attr: false,
        }, { source: 'ui' });
    }
    for (const input of fields) input.addEventListener('change', commitPeriod, { signal });
    controls.compute.form!.addEventListener('submit', commitPeriod, { signal });
    periodPreset.addEventListener('change', () => {
        const preset = PERIOD_PRESETS[periodPreset.value];
        if (!preset) return;
        startDate.value = preset.date;
        days.value = String(preset.days);
        commitPeriod();
    }, { signal });
    windowPreset.addEventListener('change', () => {
        const preset = WINDOW_PRESETS[windowPreset.value];
        if (!preset) return;
        startTime.value = preset.clock;
        hours.value = String(preset.hours);
        commitPeriod();
    }, { signal });

    function sync() {
        const s = view.value;
        startDate.value = s.date;
        days.value = String(s.days);
        startTime.value = s.time;
        hours.value = String(s.hours);
        periodPreset.value = Object.entries(PERIOD_PRESETS).find(([, spec]) =>
            spec.date === s.date && spec.days === s.days)?.[0] ?? 'custom';
        windowPreset.value = Object.entries(WINDOW_PRESETS).find(([, spec]) =>
            spec.clock === s.time && spec.hours === s.hours)?.[0] ?? 'custom';
        for (const btn of metricButtons) btn.setAttribute('aria-pressed', String(btn.dataset.metric === s.metric));
    }
    for (const btn of metricButtons) {
        btn.addEventListener('click', () => {
            const metric = btn.dataset.metric === 'continuous' ? 'continuous' : 'gross';
            if (metric !== view.value.metric) view.update({ metric, impact: false, attr: false });
        }, { signal });
    }
    sync();
    const off = view.onChange(sync);
    return {
        dispose() {
            off();
            events.abort();
        },
    };
}
