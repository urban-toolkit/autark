import '@urban-toolkit/autk-ui/styles.css';
import { choices, decimal, optional } from '@urban-toolkit/autk-ui';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

function proposal(host: HTMLElement, name: string, baseline: number, estimated: boolean,
    preview: (meters: number | null) => void) {
    const draft = choices({ meters: optional(decimal({ fallback: baseline })) });
    const height = ui.numberInput(draft, 'meters', { label: 'Height (m)' });
    height.input.addEventListener('input', () => height.input.setCustomValidity(''));
    const meters = (value: number) => value.toFixed(1) + ' m';
    const source = estimated ? 'Estimated' : 'Reported';
    const suggested = name.includes('Lower Manhattan Hospital') ? 65 : Math.ceil(baseline * 2);
    const result = ui.resultSummary({ label: name + ' · ' + source + ' height', value: meters(baseline) });
    function reset() {
        preview(null);
        editor.open();
    }
    function apply() {
        const value = draft.value.meters;
        if (value === null || value < 0.1) {
            height.input.setCustomValidity('Enter a height of at least 0.1 m.');
            height.input.reportValidity();
            return false;
        }
        const delta = value - baseline;
        // Example focus
        const comparison = ui.resultComparison({
            baseline: { label: source, value: meters(baseline) }, proposed: { label: 'Proposed', value: meters(value) },
            change: { label: 'Change', value: (delta > 0 ? '+' : '') + meters(delta) },
        });
        // End focus
        const report = ui.section({ title: name, content: comparison });
        preview(value);
        views.push({ title: 'Height report', content: report, onBack: reset });
    }
    const editor = ui.editSummary({
        label: 'Proposed height',
        summary: () => meters(suggested),
        editor: ui.editProperties([{ label: 'Height (m)', input: height.input }]),
        begin() {
            height.input.setCustomValidity('');
            draft.set('meters', suggested);
        },
        apply,
    });
    const views = ui.navStack({ title: 'Reset', content: ui.stack([result, editor]) });
    editor.open();
    host.replaceChildren(views.element);
    return () => { for (const item of [views, editor, height]) item.dispose(); };
}

// Gallery
import { pairedViews } from './paired-views';
import { computeGeometryCentroid, crsToLonLat, type AutkId } from '@urban-toolkit/autk-core';
import { buildingMap, LAYER } from '../autk-map/building-map';
import { buildingHeight } from '../autk-map/building-height';
import { MapEvent } from '@urban-toolkit/autk-map';

void runExample(async () => {
    pairedViews([2, 1]);
    const { map, byId } = await buildingMap();
    const host = document.getElementById('proposal')!;
    const title = document.getElementById('proposal-title')!;
    const layer = 'Proposed building';
    let dispose: (() => void) | undefined;
    let active: AutkId | undefined;
    let showing = false;
    onExampleDispose(() => dispose?.());
    function restore() {
        if (!showing) return;
        map.removeLayer(layer);
        map.setSkipped(LAYER, []);
        title.textContent = 'Height proposal';
        showing = false;
    }
    function select(id: AutkId) {
        const feature = byId.get(id);
        if (!feature) return;
        if (id === active) {
            map.setSelection(showing ? layer : LAYER, [id]);
            return;
        }
        restore();
        dispose?.();
        active = id;
        map.setSelection(LAYER, [id]);
        const { tallest } = buildingHeight(feature);
        if (!tallest) { host.textContent = 'No usable height for this building.'; return; }
        const name = feature.properties?.name || 'Building ' + (feature.id ?? id);
        dispose = proposal(host, name, tallest.meters, tallest.estimated, value => {
            if (value === null) {
                restore();
                map.setSelection(LAYER, [id]);
            } else {
                // Scale all parts together and leave the original data available for Reset.
                map.loadCollection(layer, { type: 'buildings', collection: { type: 'FeatureCollection', features: [feature] } });
                map.updateRenderInfo(layer, { buildingHeightScale: value / tallest.meters, isClick: true, isHover: true });
                map.setSkipped(LAYER, [id]);
                map.setSelection(layer, [id]);
                map.setTooltip(layer, () => name + '\n' + value.toFixed(1) + ' m · Proposed');
                title.textContent = 'Height report';
                showing = true;
            }
            map.draw();
        });
    }
    for (const [id, feature] of byId) {
        if (!feature.properties?.name?.includes('Lower Manhattan Hospital') || !buildingHeight(feature).tallest) continue;
        const center = computeGeometryCentroid(feature.geometry);
        if (center) {
            const [longitude, latitude] = crsToLonLat(map.workspaceCrs, center[0], center[1]);
            map.setView({ center: { longitude, latitude }, pitch: 42, zoom: 17.5 });
        }
        select(id);
        break;
    }
    map.events.on(MapEvent.CLICK, e => {
        if (e.kind === 'feature' && (e.layerId === LAYER || e.layerId === layer) && e.hit !== null) select(e.hit);
    });
    map.draw();
});
