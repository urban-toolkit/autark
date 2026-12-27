import { AutkMap } from '@urban-toolkit/autk-map';
import { ColorMapDomainStrategy, ColorMapInterpolator, isFeatureCollection } from '@urban-toolkit/autk-core';
import { exampleVariant, onExampleDispose, runExample } from '../example';
import { berlinColoring, SIZE_CLASSES } from './berlin-colors';

async function main(): Promise<void> {
    const response = await fetch(`${import.meta.env.BASE_URL}data/berlin-ortsteile.geojson`);
    if (!response.ok) throw new Error(`Could not load Berlin quarters: HTTP ${response.status}`);
    const ortsteile = await response.json();
    if (!isFeatureCollection(ortsteile)) throw new Error('Expected a GeoJSON FeatureCollection.');

    const quarters = ortsteile.features.map(({ properties }) => {
        if (!properties || !Number.isFinite(properties.area_km2)) throw new Error('Missing quarter area.');
        return properties;
    });
    // Rank a copy so the source retains its order. Equal areas share the same rank.
    const areas = quarters.map(q => q.area_km2).sort((a, b) => a - b);
    for (const quarter of quarters) {
        const rank = areas.indexOf(quarter.area_km2);
        quarter.size_class = SIZE_CLASSES[Math.floor(rank * SIZE_CLASSES.length / areas.length)];
    }

    const map = new AutkMap(document.querySelector('canvas')!, { showUi: { legend: true } });
    onExampleDispose(() => map.destroy());
    await map.init();

    let activeLayer: string | undefined;
    const applyColoring = (variant: string) => {
        const { title, property, interpolator, domain } = berlinColoring(variant);
        if (activeLayer === title) return;
        if (activeLayer) map.removeLayer(activeLayer);
        map.loadCollection(title, { collection: ortsteile, sourceCrs: 'EPSG:4326' });
        activeLayer = title;
        map.updateColorMap(title, { colorMap: {
            interpolator: ColorMapInterpolator[interpolator],
            domainSpec: domain
                ? { type: ColorMapDomainStrategy.USER, params: domain }
                : { type: ColorMapDomainStrategy.PERCENTILE },
        } });
        map.updateThematic(title, { collection: ortsteile, property: `properties.${property}` });
        map.updateRenderInfo(title, { isColorMap: true });
    };

    const initialVariant = exampleVariant('Coloring', {
        category: 'Boroughs',
        'category-short': 'Area classes',
        sequential: 'Sequential',
        diverging: 'Diverging',
    }, 'variant', applyColoring);

    applyColoring(initialVariant);
    map.fitBounds();
    map.draw();
}
void runExample(main);
