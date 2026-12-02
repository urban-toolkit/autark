import { onExampleDispose, runExample } from '../example';
import { NamedSelection, SelectionEvent, crsToLonLat, pointInRing } from '@urban-toolkit/autk-core';
import type { LonLat, Ring } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection, selectionSql } from '@urban-toolkit/autk-db';
import type { TableLayout } from '@urban-toolkit/autk-db';
import { AutkMap, RegionDrawer, RegionDrawerEvent } from '@urban-toolkit/autk-map';
import type { DrawTool } from '@urban-toolkit/autk-map';
import type { Feature, FeatureCollection, Polygon } from 'geojson';

const BASE_URL = (import.meta as any).env.BASE_URL;

const HELP: Record<Exclude<DrawTool, 'arrow'>, string> = {
    none: 'Drag to pan · Scroll to zoom · Choose Polygon or Rectangle to draw a query region',
    polygon: 'Click vertices · Double-click, press Enter, or click the first vertex to finish · Escape cancels',
    rectangle: 'Drag a rectangle over the map · Scroll to zoom',
};

const INITIAL_MIDTOWN_RING: Ring = [
    [-73.996, 40.745],
    [-73.968, 40.745],
    [-73.968, 40.768],
    [-73.996, 40.768],
    [-73.996, 40.745],
];

function setText(id: string, value: string): void {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

async function main(): Promise<void> {
    const db = new AutkDb();
    const canvas = document.querySelector<HTMLCanvasElement>('canvas')!;
    const map = new AutkMap(canvas, { showUi: false });
    let drawer: RegionDrawer | null = null;

    onExampleDispose(() => {
        drawer?.destroy();
        map.destroy();
        void db.destroy();
    });

    await db.init();
    await db.loadGeojson({
        geojsonFileUrl: `${BASE_URL}data/mnt_neighs.geojson`,
        outputTableName: 'neighborhoods',
        layerType: 'polygons',
    });
    await db.loadCsv({
        csvFileUrl: `${BASE_URL}data/noise_manhattan_clean.csv`,
        outputTableName: 'noise',
        geometryColumns: { latColumnName: 'latitude', longColumnName: 'longitude' },
    });

    const workspaceCrs = db.getWorkspaceConfiguration().crs;
    const layout: TableLayout = {
        report: { geometry: 'geometry', crs: workspaceCrs },
    };

    const neighborhoods = await db.getLayer('neighborhoods');
    const noise = await db.getLayer('noise');
    if (!isVectorFeatureCollection(neighborhoods) || !isVectorFeatureCollection(noise)) {
        throw new Error('Expected vector layers for neighborhoods and noise.');
    }

    // Keep WGS84 lon/lat coordinates of every noise point for live client-side pointInRing highlighting.
    const reportLonLats: (LonLat | null)[] = noise.features.map((feature) => {
        if (feature.geometry.type !== 'Point') return null;
        const [wx, wy] = feature.geometry.coordinates;
        return crsToLonLat(workspaceCrs, wx, wy);
    });
    const totalReports = noise.features.length;

    await map.init();
    map.loadCollection('neighborhoods', { collection: neighborhoods, type: 'polygons' });
    map.updateRenderInfo('neighborhoods', {
        color: { r: 226, g: 232, b: 240, alpha: 1 },
        opacity: 0.7,
        showBorders: true,
    });
    map.loadCollection('noise', { collection: noise, type: 'points' });
    map.updateRenderInfo('noise', {
        color: { r: 51, g: 65, b: 85, alpha: 1 },
        opacity: 0.55,
        pointSize: 35,
    });
    map.fitBounds();

    const selection = new NamedSelection('Drawn regions', '#c2410c');
    drawer = new RegionDrawer(map, canvas.parentElement!, { color: () => selection.color });

    let hasDrawnLayer = false;
    let ticket = 0;

    const refresh = async () => {
        const rings = selection.places
            .filter((place): place is { kind: 'region'; ring: Ring } => place.kind === 'region')
            .map((place) => place.ring);

        if (hasDrawnLayer) {
            map.removeLayer('drawn-regions');
            hasDrawnLayer = false;
        }
        if (rings.length > 0) {
            const regionFeatures: Feature<Polygon>[] = rings.map((ring) => ({
                type: 'Feature',
                properties: {},
                geometry: { type: 'Polygon', coordinates: [ring] },
            }));
            const collection: FeatureCollection<Polygon> = { type: 'FeatureCollection', features: regionFeatures };
            map.loadCollection('drawn-regions', { collection, type: 'polygons', sourceCrs: 'EPSG:4326' });
            map.updateRenderInfo('drawn-regions', {
                color: { r: 194, g: 65, b: 12, alpha: 1 },
                opacity: 0.25,
                showBorders: true,
            });
            hasDrawnLayer = true;
        }

        // Highlight matching points on the map using autk-core's pointInRing.
        const matchedIndices: number[] = [];
        if (rings.length > 0) {
            for (let i = 0; i < reportLonLats.length; i++) {
                const pt = reportLonLats[i];
                if (pt && rings.some((ring) => pointInRing(pt, ring))) {
                    matchedIndices.push(i);
                }
            }
        }
        map.setSelection('noise', matchedIndices);

        setText('region-count', String(rings.length));
        setText('client-count', matchedIndices.length.toLocaleString('en-US'));
        document.querySelector<HTMLButtonElement>('#undo-region')!.disabled = selection.isEmpty;
        document.querySelector<HTMLButtonElement>('#clear-regions')!.disabled = selection.isEmpty;

        const where = selectionSql(selection, layout, { at: ['report'] });
        setText('sql-preview', where.length > 180 ? `${where.slice(0, 177)}…` : where);

        const currentTicket = ++ticket;
        const rows = await db.rawQuery({
            query: `SELECT count(*) AS n FROM noise WHERE ${where}`,
            output: { type: 'RETURN_OBJECT' },
        }) as { n: number | bigint }[];
        if (currentTicket !== ticket) return;

        const sqlCount = Number(rows[0]?.n ?? 0);
        setText('sql-count', sqlCount.toLocaleString('en-US'));
        const pct = totalReports > 0 ? ((sqlCount / totalReports) * 100).toFixed(1) : '0.0';
        setText('share-pct', `${pct}% of ${totalReports.toLocaleString('en-US')}`);
    };

    selection.events.on(SelectionEvent.CHANGE, () => { void refresh(); });

    drawer.events.on(RegionDrawerEvent.REGION, ({ ring }) => {
        try {
            // Validate ring before adding so self-intersecting polygons report clear feedback.
            const probe = new NamedSelection('probe', '#000');
            probe.addPlace({ kind: 'region', ring });
            selectionSql(probe, layout, { at: ['report'] });
            setText('draw-feedback', '');
            selection.addPlace({ kind: 'region', ring });
        } catch (error) {
            setText('draw-feedback', `Region ignored: ${(error as Error).message}`);
        }
    });

    document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((button) => {
        button.addEventListener('click', () => {
            const tool = button.dataset.tool as Exclude<DrawTool, 'arrow'>;
            drawer?.setTool(tool);
            document.querySelectorAll<HTMLButtonElement>('[data-tool]').forEach((b) => {
                b.setAttribute('aria-pressed', String(b === button));
            });
            setText('tool-help', HELP[tool]);
        });
    });

    document.querySelector('#undo-region')!.addEventListener('click', () => {
        setText('draw-feedback', '');
        selection.undo();
    });
    document.querySelector('#clear-regions')!.addEventListener('click', () => {
        setText('draw-feedback', '');
        selection.clear();
    });

    // Seed with a Midtown rectangle so the map, SQL predicate, and counts are immediately visible.
    selection.addPlace({ kind: 'region', ring: INITIAL_MIDTOWN_RING });
    map.draw();
}

void runExample(main);
