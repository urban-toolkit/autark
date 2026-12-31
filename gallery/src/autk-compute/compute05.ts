import { ComputeRaycast } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { MapEvent } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { downtown, points } from './downtown';
import { antenna, roof, sightLines } from './sight-lines';
import { drawProfile } from './sight-profile';

function text(id: string, value: string) {
    document.getElementById(id)!.textContent = value;
}

async function main() {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    onExampleDispose(() => lifetime.abort());
    const city = await downtown(signal, {
        workspace: 'sight_lines', pickOn: 'click', context: ['surface', 'parks', 'water'],
    });
    const { map } = city;
    const { origins, tower, start, scene: input } = sightLines(city.roads, city.layers[0].collection);
    const [x, y] = input.coordinateOrigin;
    const scene = await new ComputeRaycast().prepare(input);
    if (signal.aborted) return scene.dispose();
    signal.addEventListener('abort', () => void scene.dispose(), { once: true });

    const trace = (height: number) => scene.run({
        origins, sampling: { type: 'target', target: [x, y, height] }, query: { type: 'closest' }, signal,
    });
    const lower = await trace(roof);
    const upper = await trace(antenna);
    signal.throwIfAborted();

    const totals = { both: 0, antenna: 0, neither: 0 };
    for (const point of origins.features) {
        const id = point.autkId;
        const visibility = upper.hitById(id) ? 'neither' : lower.hitById(id) ? 'antenna' : 'both';
        point.properties!.visibility = visibility;
        totals[visibility]++;
    }
    for (const [key, value] of Object.entries(totals)) text(key, value.toLocaleString('en-US'));
    const byId = indexFeatures(origins);
    map.updateRenderInfo('blocks', { opacity: 0.72, isClick: false });
    map.setSelection('blocks', [tower.autkId]);
    map.loadCollection('observers', { collection: origins, type: 'points' });
    map.updateColorMap('observers', {
        colorMap: {
            type: 'categorical', colors: ['#138464', '#e77b14', '#7b8796'],
            domainSpec: { type: ColorMapDomainStrategy.USER, params: ['both', 'antenna', 'neither'] },
        },
    });
    map.updateThematic('observers', { collection: origins, property: 'properties.visibility' });
    map.updateRenderInfo('observers', { isColorMap: true, isClick: true, pointSize: 9 });

    map.fitBounds(undefined, { height: roof });
    let version = 0;
    async function select(id: AutkId, request: number) {
        const point = byId.get(id)!;
        const [east, north, height] = point.geometry.coordinates;
        const hits = [lower.hitById(id), upper.hitById(id)];
        // Sample the intervening skyline on the same mesh. These vertical rays
        // are only for the profile. The two target rays determine visibility.
        const columns = 480;
        const section = await scene.run({
            origins: points(Array.from({ length: columns }, (_, i) => {
                const t = (i + 0.5) / columns;
                return [east + (x - east) * t, north + (y - north) * t, antenna + 1];
            })),
            sampling: { type: 'direction', direction: [0, 0, -1] },
            query: { type: 'closest' }, signal,
        });
        if (signal.aborted || request !== version) return;
        const blockers = hits.flatMap(hit => hit ? [hit.autkId] : []);
        city.highlight(blockers);
        if (request > 1) map.removeLayer('route');
        map.loadCollection('route', {
            type: 'polylines',
            collection: { type: 'FeatureCollection', features: [{
                type: 'Feature', properties: {},
                geometry: { type: 'LineString', coordinates: [[east, north], [x, y]] },
            }] },
        });
        map.updateRenderInfo('route', { polylinesWidth: 7, color: { r: 42, g: 75, b: 178, alpha: 1 } });
        city.mark([[east, north]]);
        map.updateRenderInfo('sites', { pointSize: 18 });
        map.ui.setAttribution([{ text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' }]);
        map.draw();

        setExampleState('ready', origins.features.length.toLocaleString('en-US') + ' street points');
        text('street', point.properties!.name);
        const names = [...new Set(blockers)].map(key => city.name(key).replace('World Trade Center Transportation Hub - ', ''));
        const obstruction = names.length === 2 ? `Roof — ${names[0]} · Antenna — ${names[1]}` : names[0];
        text('obstruction', obstruction ?? 'Both sight lines are clear.');
        const distance = Math.hypot(x - east, y - north);
        for (const [i, label] of ['roof', 'tip'].entries()) {
            const hit = hits[i];
            text(label, hit ? `Blocked at ${Math.round(hit.distance)} m` : 'Visible');
        }
        drawProfile(distance, height, hits, section.collection.features.map(f => section.hitById(f.autkId)));
    }
    await select(start.autkId, ++version);
    map.events.on(MapEvent.CLICK, ({ kind, layerId, selection }) => {
        if (kind !== 'feature') return;
        if (layerId !== 'observers' || !selection.length) return;
        // The site marker tracks the active point. Keep picking independent of prior clicks.
        const id = selection[selection.length - 1];
        map.setSelection('observers', []);
        const request = ++version;
        void select(id, request).catch(error => {
            if (signal.aborted || request !== version) return;
            console.error(error);
            setExampleState('error', 'Unable to draw the profile. Try another point.');
        });
    });
}

void runExample(main, true);
