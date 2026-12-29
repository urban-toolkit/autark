import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { bindUrl, choices, polygonsParam, ringParam, ringsParam, text } from '@urban-toolkit/autk-ui';

function studyAreas() {
    const options = { digits: 10, geographic: true, requireClosed: true };
    // Example focus
    const region = ringParam(options);
    const regions = ringsParam(options);
    const polygons = polygonsParam(options);
    // End focus
    // A polygon groups an exterior and its holes. DB09 draws independent, single-ring places.
    const view = choices({ area: region, areas: regions, flows: polygons, arrows: text({ fallback: '' }) });
    onExampleDispose(bindUrl(view, { part: 'hash' }));
    return view;
}

// Gallery
import { MapEvent } from '@urban-toolkit/autk-map';
import type { LonLat, Ring } from '@urban-toolkit/autk-core';
import { clearAreas, startDatabase, taxiMap, taxiStudy, INITIAL_MIDTOWN } from '../autk-db/taxi-flows';
void runExample(async () => {
    const db = await startDatabase();
    onExampleDispose(() => { void db.destroy(); });
    const map = await taxiMap();
    const study = await taxiStudy(map, db);
    onExampleDispose(study.dispose);
    const view = studyAreas();
    const host = document.getElementById('tools')!;
    let restoring = false;
    function restore() {
        const { area, areas, flows, arrows } = view.value;
        restoring = true;
        try {
            clearAreas(map);
            for (const ring of area ? [area] : areas) map.createNamedSelection().addPlace({ kind: 'region', ring });
            const segments = arrows.split(';');
            for (let i = 0; i + 1 < flows.length; i += 2) {
                const from = flows[i], to = flows[i + 1];
                const points = segments[i / 2]?.split(',').map(Number);
                if (from.length !== 1 || to.length !== 1 || points?.length !== 4 ||
                    !points.every((value, j) => Number.isFinite(value) && Math.abs(value) <= (j % 2 ? 90 : 180))) continue;
                map.createNamedSelection().addFlow({ from: { kind: 'region', ring: from[0] },
                    to: { kind: 'region', ring: to[0] }, a: [points[0], points[1]], b: [points[2], points[3]] });
            }
            map.draw();
        } finally {
            restoring = false;
        }
        return study.refresh(map.namedSelections);
    }
    function save() {
        if (restoring) return;
        const rings: Ring[] = [];
        const flows: Ring[][] = [];
        const arrows: LonLat[][] = [];
        for (const selection of map.namedSelections) {
            for (const place of selection.places) if (place.kind === 'region') rings.push(place.ring);
            for (const flow of selection.flows) {
                if (flow.from.kind !== 'region' || flow.to.kind !== 'region') continue;
                flows.push([flow.from.ring], [flow.to.ring]);
                arrows.push([flow.a, flow.b]);
            }
        }
        view.update({ area: rings.length === 1 ? rings[0] : null, areas: rings.length === 1 ? [] : rings,
            flows, arrows: arrows.map(pair => pair.flat().join(',')).join(';') }, { history: 'push' });
        void study.refresh(map.namedSelections);
    }
    const clear = ui.button({ label: 'Clear areas', onClick() {
        view.update({ area: null, areas: [], flows: [], arrows: '' }, { history: 'push' });
        void restore();
    } });
    const midtown = ui.button({ label: 'Add Midtown', onClick() {
        const midtown = { kind: 'region', ring: INITIAL_MIDTOWN } as const;
        if (!map.namedSelections.some(selection => selection.hasPlace(midtown))) {
            map.createNamedSelection('Midtown').addPlace(midtown);
        }
    } });
    host.append(midtown.element, clear.element);
    onExampleDispose(() => { clear.dispose(); midtown.dispose(); });
    await restore();
    map.events.on(MapEvent.NAMED_SELECTION, save);
    onExampleDispose(view.onChange((_, __, options) => { if (options.source === 'url') void restore(); }));
});
