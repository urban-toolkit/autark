import { getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { runExample } from '../example';
import { buildingMap, LAYER } from './building-map';
import { MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection, Geometry } from 'geojson';
import { summarizeHeights } from './building-height';

function text(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function summarize(buildings: FeatureCollection<Geometry | null>, ids: AutkId[]): void {
    const selected = getFeatures(buildings, ids);
    const { reported, estimated, tallest, average, skipped } = summarizeHeights(selected);
    const height = (meters: number | null) => meters === null ? '—' : `${meters.toFixed(1)} m`;

    text('info-title', selected.length === 0 ? 'No buildings selected' : `${selected.length} ${selected.length === 1 ? 'building' : 'buildings'}`);
    text('agg-reported', String(reported));
    text('agg-estimated', String(estimated));
    text('agg-tallest', height(tallest));
    text('agg-average', height(average));
    text('selection-status', selected.length === 0 ? 'No selection'
        : `${selected.length} selected · ${skipped} ${skipped === 1 ? 'part' : 'parts'} skipped`);
    document.querySelector<HTMLButtonElement>('#clear-selection')!.disabled = selected.length === 0;
}

async function main(): Promise<void> {
    const { map, buildings } = await buildingMap();
    // Picking toggles ids, so repeated clicks accumulate a selection.
    map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
        if (kind !== 'feature') return;
        if (layerId === LAYER) summarize(buildings, selection);
    });
    document.querySelector('#clear-selection')!.addEventListener('click', () => {
        map.setSelection(LAYER, []);
        summarize(buildings, []);
    });

    map.draw();
    summarize(buildings, []);
}
void runExample(main);
