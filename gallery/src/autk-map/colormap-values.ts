import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';
import { ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { exampleVariant, onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as any).env.BASE_URL;

/** Berlin boroughs in the official 01–12 order used by the categorical legend. */
const BERLIN_BEZIRKE = [
    'Mitte',
    'Friedrichshain-Kreuzberg',
    'Pankow',
    'Charlottenburg-Wilmersdorf',
    'Spandau',
    'Steglitz-Zehlendorf',
    'Tempelhof-Schöneberg',
    'Neukölln',
    'Treptow-Köpenick',
    'Marzahn-Hellersdorf',
    'Lichtenberg',
    'Reinickendorf',
];

const SIZE_CLASSES = ['1', '2', '3', '4', '5', '6', '7', '8'];

const VARIANT_LAYER_IDS: Record<string, string> = {
    category: 'Berlin boroughs (Bezirk)',
    'category-short': 'Quarter size class (quantile 1–8)',
    sequential: 'Berlin quarter surface area (km²)',
    diverging: 'Quarter area relative to city distribution (km²)',
};

async function main(): Promise<void> {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.loadGeojson({ geojsonFileUrl: `${BASE_URL}data/berlin-ortsteile.geojson`, outputTableName: 'ortsteile' });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!, { showUi: { legend: true } });
    onExampleDispose(() => map.destroy());
    await map.init();

    const ortsteile = await db.getLayer('ortsteile');
    const sortedAreas = ortsteile.features
        .map((f) => Number(f.properties?.area_km2 ?? 0))
        .sort((a, b) => a - b);
    for (const feature of ortsteile.features) {
        const area = Number(feature.properties?.area_km2 ?? 0);
        const rank = sortedAreas.findIndex((value) => value >= area);
        const bucket = Math.min(SIZE_CLASSES.length - 1, Math.floor((Math.max(rank, 0) / sortedAreas.length) * SIZE_CLASSES.length));
        if (feature.properties) {
            feature.properties.size_class = SIZE_CLASSES[bucket];
        }
    }

    let activeLayerId: string | null = null;

    const applyColoring = (variant: string) => {
        const nextLayerId = VARIANT_LAYER_IDS[variant] ?? VARIANT_LAYER_IDS.category;
        if (activeLayerId && activeLayerId !== nextLayerId) {
            map.removeLayer(activeLayerId);
        }
        if (activeLayerId !== nextLayerId) {
            map.loadCollection(nextLayerId, { collection: ortsteile });
            activeLayerId = nextLayerId;
        }

        if (variant === 'category') {
            map.updateColorMap(nextLayerId, { colorMap: {
                interpolator: ColorMapInterpolator.CAT_PAIRED,
                domainSpec: { type: ColorMapDomainStrategy.USER, params: BERLIN_BEZIRKE },
            } });
            map.updateThematic(nextLayerId, { collection: ortsteile, property: 'properties.bezirk' });
        } else if (variant === 'category-short') {
            map.updateColorMap(nextLayerId, { colorMap: {
                interpolator: ColorMapInterpolator.CAT_PAIRED,
                domainSpec: { type: ColorMapDomainStrategy.USER, params: SIZE_CLASSES },
            } });
            map.updateThematic(nextLayerId, { collection: ortsteile, property: 'properties.size_class' });
        } else {
            map.updateColorMap(nextLayerId, { colorMap: {
                interpolator: variant === 'diverging' ? ColorMapInterpolator.DIV_RED_BLUE : ColorMapInterpolator.SEQ_BLUES,
                domainSpec: { type: ColorMapDomainStrategy.PERCENTILE },
            } });
            map.updateThematic(nextLayerId, { collection: ortsteile, property: 'properties.area_km2' });
        }
        map.updateRenderInfo(nextLayerId, { isColorMap: true });
    };

    const initialVariant = exampleVariant('Coloring', {
        category: 'By borough (vertical list)',
        'category-short': 'By size class 1–8 (compact bar)',
        sequential: 'By area (white–blue, 2-line title)',
        diverging: 'By area (red–blue, 2-line title)',
    }, 'variant', applyColoring);

    applyColoring(initialVariant);
    map.fitBounds();
    map.draw();
}
void runExample(main);
