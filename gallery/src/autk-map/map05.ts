import type { AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose, runExample } from '../example';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';

const LAYER = 'table_osm_buildings';

async function main(): Promise<void> {
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { pickOn: 'click' });
    const db = new AutkDb();
    onExampleDispose(() => {
        map.destroy();
        void db.destroy();
    });
    await db.init({ duckdbBundles });
    await db.loadOsm({
        pbfFileUrl: `${import.meta.env.BASE_URL}data/boston-harbor.osm.pbf`,
        queryArea: { bbox: [-71.090, 42.340, -71.035, 42.377] },
        autoLoadLayers: { layers: ['surface', 'parks', 'water', 'roads', 'buildings'] },
    });
    await map.init();
    for (const layer of db.getLayersMetadata()) {
        map.loadCollection(layer.name, { collection: await db.getLayer(layer.name), type: layer.type });
    }
    map.updateRenderInfo(LAYER, { isClick: true });
    map.fitBounds();

    const hideButton = document.querySelector<HTMLButtonElement>('#hide-selected')!;
    const restoreButton = document.querySelector<HTMLButtonElement>('#restore-all')!;
    const status = document.querySelector('#map-status')!;
    const hidden = new Set<AutkId>();
    let selected: AutkId | null = null;

    function refresh() {
        hideButton.disabled = selected === null;
        restoreButton.disabled = hidden.size === 0;
        status.textContent = hidden.size === 0 ? 'Interactive map'
            : `${hidden.size} ${hidden.size === 1 ? 'building' : 'buildings'} hidden`;
    }

    map.events.on(MapEvent.CLICK, ({ kind, selection, layerId }) => {
        if (kind !== 'feature') return;
        if (layerId !== LAYER) return;
        selected = selection.length === 0 ? null : selection[selection.length - 1]!;
        map.setSelection(LAYER, selected === null ? [] : [selected]);
        refresh();
    });

    // setSkipped replaces the entire hidden set. An empty set restores every building.
    function applyVisibility() {
        map.setSkipped(LAYER, [...hidden]);
        selected = null;
        map.setSelection(LAYER, []);
        refresh();
    }

    hideButton.addEventListener('click', () => {
        if (selected === null) return;
        hidden.add(selected);
        applyVisibility();
    });
    restoreButton.addEventListener('click', () => {
        hidden.clear();
        applyVisibility();
    });

    map.draw();
    refresh();
}
void runExample(main, true);
