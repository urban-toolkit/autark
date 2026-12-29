import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { choices, date, decimal, optional, text } from '@urban-toolkit/autk-ui';

function proposal(host: HTMLElement, name: string, baseline: number, estimated: boolean) {
    const today = new Date().toISOString().slice(0, 10);
    // Example focus
    const draft = choices({
        height: optional(decimal({ min: 0.1, fallback: baseline })),
        review: date({ fallback: today }), note: text({ fallback: '' }),
    });
    // End focus
    const height = document.createElement('input');
    height.type = 'number';
    height.min = '0.1';
    height.step = 'any';
    height.required = true;
    height.className = 'autk-input';
    const day = ui.dateInput(draft, 'review', { label: 'Review date' });
    const note = ui.textInput(draft, 'note', { label: 'Design note' });
    const meters = (value: number) => value.toFixed(1) + ' m';
    const editor = ui.editSummary({
        label: 'Proposed height',
        summary: () => draft.value.height === null ? 'No proposal' : meters(draft.value.height),
        editor: ui.editProperties([{ label: 'Height (m)', input: height }]),
        begin() { height.value = String(draft.value.height ?? baseline); },
        apply() {
            if (!height.reportValidity()) return false;
            draft.set('height', height.valueAsNumber);
            actions.actions[0].element.disabled = false;
        },
    });
    const actions = ui.actionList({ label: 'Building actions', items: [{ label: 'Compare heights', onClick() {
        const value = draft.value.height;
        if (value === null) return;
        const change = value - baseline;
        const comparison = ui.resultComparison({
            baseline: { label: estimated ? 'Estimated' : 'Reported', value: meters(baseline) },
            proposed: { label: 'Proposed', value: meters(value) },
            change: { label: 'Change', value: (change > 0 ? '+' : '') + meters(change) },
        });
        views.push({ title: 'Height comparison', content: comparison }, actions.actions[0].element);
    } }] });
    actions.actions[0].element.disabled = true;
    const views = ui.navStack({ title: name, content: ui.stack([editor, day, note, actions]) });
    const detail = ui.navDetail({ label: 'Edit proposal', title: name, backLabel: 'Building', content: views });
    const result = ui.resultSummary({ label: name, value: meters(baseline) + (estimated ? ' · Estimated' : ' · Reported'), details: detail });
    host.replaceChildren(result.element);
    return () => { for (const item of [detail, views, actions, editor, day, note]) item.dispose(); };
}

// Gallery
import { buildingMap, LAYER } from '../autk-map/building-map';
import { buildingHeight } from '../autk-map/building-height';
import { MapEvent } from '@urban-toolkit/autk-map';
void runExample(async () => {
    const { map, byId } = await buildingMap();
    const host = document.getElementById('proposal')!;
    let dispose: (() => void) | undefined;
    onExampleDispose(() => dispose?.());
    map.events.on(MapEvent.CLICK, e => {
        if (e.kind !== 'feature' || e.layerId !== LAYER || e.hit === null) return;
        const feature = byId.get(e.hit);
        if (!feature) return;
        map.setSelection(LAYER, [e.hit]);
        dispose?.();
        const { tallest } = buildingHeight(feature);
        if (!tallest) { host.textContent = 'No usable height for this building.'; return; }
        const name = feature.properties?.name || 'Building ' + (feature.id ?? e.hit);
        dispose = proposal(host, name, tallest.meters, tallest.estimated);
    });
    map.draw();
});
