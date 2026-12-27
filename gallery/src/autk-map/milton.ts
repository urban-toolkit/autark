import { ColorMap, ColorMapDomainStrategy, computeBoundingBox, computeGeometryCentroid, indexFeatures } from '@urban-toolkit/autk-core';
import { AutkDb, isVectorFeatureCollection } from '@urban-toolkit/autk-db';
import { AutkMap } from '@urban-toolkit/autk-map';
// Add autarkDbAssets() from '@urban-toolkit/autk-db/vite' to your Vite plugins.
import { duckdbBundles } from 'virtual:autark-db-assets';

async function loadMilton(data: string) {
    const db = new AutkDb();
    await db.init({ duckdbBundles });
    try {
        await db.loadGeojson({
            geojsonFileUrl: data + 'milton-2024-10-10.geojson',
            outputTableName: 'milton', sourceCrs: 'EPSG:4326',
        });
        return await db.getLayer('milton');
    } finally {
        await db.destroy();
    }
}

export async function renderMilton(map: AutkMap, data: string) {
    const storm = await loadMilton(data);
    if (!isVectorFeatureCollection(storm)) throw new Error('Expected storm geometries.');
    const byId = indexFeatures(storm);
    const points = storm.features.filter(f => f.geometry.type === 'Point');
    const lines = storm.features.filter(f => f.geometry.type === 'LineString');
    const polygons = storm.features.filter(f => f.geometry.type === 'Polygon');

    // The local Natural Earth basemap is independent of the storm bulletin.
    const land = await fetch(data + 'western-atlantic-land.geojson');
    if (!land.ok) throw new Error(`Could not load the basemap (HTTP ${land.status}).`);
    map.loadCollection('land', { collection: await land.json(), type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('land', {
        color: ColorMap.hexToRgb('#fffdf7'), strokeColor: ColorMap.hexToRgb('#81979e'), showBorders: true,
    });

    const areas = [
        ['Poly_Green', '#ffcb51'], ['Poly_Orange', '#ff841f'],
        ['Poly_Red', '#e7364c'], ['Poly_Cones', '#49c9ca'],
    ] as const;
    for (const [id, color] of areas) {
        const features = polygons.filter(f => f.properties?.Class === id);
        map.loadCollection(id, { collection: { ...storm, features }, type: 'polygons' });
        map.updateRenderInfo(id, { color: ColorMap.hexToRgb(color), opacity: 0.58, showBorders: false });
    }

    // Both phases share one hover layer. Color each segment using its forecast flag.
    const track = { ...storm, features: lines.map(f => ({
        ...f, properties: { ...f.properties, phase: f.properties?.forecast ? 'Forecast' : 'Recorded' },
    })) };
    map.loadCollection('track', { collection: track, type: 'polylines' });
    map.updateColorMap('track', { colorMap: {
        type: 'categorical', colors: ['#182e54', '#006d70'],
        domainSpec: { type: ColorMapDomainStrategy.USER, params: ['Recorded', 'Forecast'] },
    } });
    map.updateThematic('track', { collection: track, property: 'properties.phase' });
    map.updateRenderInfo('track', { isColorMap: true, polylinesWidth: 32000 });

    // The tiny timestamp polygons stay in the source. Draw a legible symbol at each center.
    const markers = polygons.filter(f => f.properties?.featuretype === 'PointRadii').map(f => ({
        ...f, geometry: { type: 'Point' as const, coordinates: computeGeometryCentroid(f.geometry)! },
    }));
    map.loadCollection('times', { collection: { ...storm, features: markers }, type: 'points' });
    map.updateRenderInfo('times', { color: ColorMap.hexToRgb('#6b3493'), pointSize: 34000 });
    map.loadCollection('position', { collection: { ...storm, features: points }, type: 'points' });
    map.updateRenderInfo('position', { color: ColorMap.hexToRgb('#1e42bd'), pointSize: 68000 });

    const forecastIds = lines.filter(f => f.properties?.forecast).map(f => f.autkId);
    // GDACS timestamp labels use DD/MM HH:mm UTC within this October 2024 bulletin.
    const futureMarkers = markers.filter(f => {
        const [day, month, hour, minute] = f.properties!.polygonlabel.match(/\d+/g).map(Number);
        return Date.UTC(2024, month - 1, day, hour, minute) > Date.UTC(2024, 9, 10, 21);
    }).map(f => f.autkId);

    function showLayers(forecast: boolean, times: boolean) {
        map.setSkipped('track', forecast ? [] : forecastIds);
        map.updateRenderInfo('Poly_Cones', { isSkip: !forecast });
        map.setSkipped('times', forecast ? [] : futureMarkers);
        map.updateRenderInfo('times', { isSkip: !times });
        const active = times ? 'times' : 'track';
        map.updateRenderInfo(active, { isHover: true });
        map.setTooltip(active, id => {
            const properties = byId.get(id)?.properties;
            if (!properties) return null;
            if (times) return properties.polygonlabel;
            const intensity: Record<string, string> = { HU: 'Hurricane', TS: 'Tropical storm', TD: 'Tropical depression' };
            return `${properties.forecast ? 'Forecast' : 'Recorded'} · ${intensity[properties.polygonlabel] ?? properties.polygonlabel}`;
        });
    }

    const bounds = computeBoundingBox(storm)!;
    map.fitBounds([bounds.minLon, bounds.minLat, bounds.maxLon, bounds.maxLat]);
    const counts = {
        total: storm.features.length, points: points.length, lines: lines.length, polygons: polygons.length,
        recorded: lines.length - forecastIds.length, forecast: forecastIds.length, markers: markers.length,
    };
    return { counts, showLayers };
}
