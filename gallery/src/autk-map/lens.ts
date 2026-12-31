import { ColorMapDomainStrategy, ColorMapInterpolator, reprojectBounds } from '@urban-toolkit/autk-core';
import { AutkDb } from '@urban-toolkit/autk-db';
import { duckdbBundles } from 'virtual:autark-db-assets';
import { AutkMap } from '@urban-toolkit/autk-map';
import { onExampleDispose, runExample } from '../example';
import { CORINE_PALETTE } from './corine-palette';

const BASE_URL = import.meta.env.BASE_URL;
/** The old town of Lisbon and the park of Monsanto to the west of it, in longitude and latitude. */
const LENS: [number, number, number, number] = [-9.215, 38.698, -9.125, 38.745];

async function main(): Promise<void> {
    const db = new AutkDb();
    onExampleDispose(() => { void db.destroy(); });
    await db.init({ duckdbBundles });
    await db.loadGeoTiff({
        geotiffFileUrl: `${BASE_URL}data/lisbon-population-2020.tif`, sourceCrs: 'EPSG:4326', outputTableName: 'population',
    });
    await db.loadGeoTiff({
        geotiffFileUrl: `${BASE_URL}data/lisbon-corine-2018-rgb.tif`, sourceCrs: 'EPSG:4326', outputTableName: 'land_cover',
        resampleMethod: 'nearest',
    });

    const map = new AutkMap(document.querySelector<HTMLCanvasElement>('canvas')!);
    onExampleDispose(() => map.destroy());
    map.style.setPredefinedStyle('light');
    await map.init();
    map.loadCollection('population', { collection: await db.getRaster('population'), type: 'raster', property: 'band_1' });
    map.updateColorMap('population', { colorMap: {
        interpolator: ColorMapInterpolator.SEQ_YL_OR_RD,
        domainSpec: { type: ColorMapDomainStrategy.PERCENTILE, params: [0, 98] },
    } });
    map.loadCollection('land_cover', {
        collection: await db.getRaster('land_cover'), type: 'raster', property: ['band_1', 'band_2', 'band_3'],
    });
    map.updateColorMap('land_cover', { colorMap: CORINE_PALETTE });
    map.updateRenderInfo('land_cover', { isColorMap: true, isLens: true });

    const placeLens = () => map.setLens(reprojectBounds(LENS, 'EPSG:4326', map.workspaceCrs));
    placeLens();
    const reset = document.querySelector<HTMLButtonElement>('#reset-lens')!;
    reset.addEventListener('click', placeLens);
    onExampleDispose(() => {
        reset.removeEventListener('click', placeLens);
        reset.disabled = true;
    });
    reset.disabled = false;
    map.fitBounds();
    map.draw();
}
void runExample(main);
