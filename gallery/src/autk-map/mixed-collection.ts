import { AutkMap } from '@urban-toolkit/autk-map';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { exampleVariant, onExampleDispose, runExample } from '../example';

const db = new AutkDb();
let loaded = false;
const table = 'district';
const colors = {
    roads: { r: 93, g: 115, b: 146 },
    buildings: { r: 35, g: 148, b: 144 },
    points: { r: 232, g: 101, b: 44 },
};
window.addEventListener('pagehide', () => { void db.destroy(); }, { once: true });

async function main() {
    const role = exampleVariant('Show', { all: 'All layers', roads: 'Roads', buildings: 'Buildings', points: 'Tram stops' });
    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!, { showUi: false });
    onExampleDispose(() => map.destroy());
    await map.init();
    if (!loaded) {
        await db.init({ duckdbBundles });
        await db.loadGeojson({
            geojsonFileUrl: `${(import.meta as any).env.BASE_URL}data/market-district.geojson`,
            outputTableName: table, sourceCrs: 'EPSG:3395',
        });
        loaded = true;
    }
    const collection = await db.getLayer(table);
    const types = (Object.keys(colors) as (keyof typeof colors)[]).filter(type => role === 'all' || role === type);
    // Map has one active hover layer. Focus buildings in the combined view.
    const hover = role === 'all' ? 'buildings' : role;
    for (const type of types) {
        map.loadCollection(type, { collection, type });
        map.updateRenderInfo(type, { color: { ...colors[type], alpha: 1 }, isHover: type === hover, ...(type === 'points' && { pointSize: 4 }) });
        if (type !== hover) continue;
        map.setTooltip(type, id => {
            const index = map.getFeatureIndex(type).indexOf(id);
            return index === undefined ? null : `${index + 1} · ${collection.features[index].properties?.name}`;
        });
    }
    const rows = collection.features.map((feature, index) => {
        const item = document.createElement('div');
        const label = document.createElement('dt');
        label.textContent = `${index + 1} · ${feature.properties?.name}`;
        const value = document.createElement('dd');
        value.textContent = feature.geometry?.type ?? 'No location';
        item.append(label, value);
        return item;
    });
    document.querySelector('#rows')!.replaceChildren(...rows);
    document.querySelector('#row-count')!.textContent = `${rows.length} rows in every view`;
    document.querySelector('#map-help span')!.textContent =
        `Hover over ${hover === 'points' ? 'tram stops' : hover} to identify a source row · Shift-drag to tilt · Scroll to zoom`;
    document.querySelector('#role')!.textContent = `Rendering ${types.join(', ')}`;
    document.querySelector('#map-status')!.textContent = 'Mixed geometry · EPSG:3395';
    map.fitBounds();
    map.draw();
}

void runExample(main, true);
