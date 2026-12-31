import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { expect, test } from '../test';

for (const { id, imagery, terrain } of [
    { id: 'MAP11', imagery: true, terrain: 'none' },
    { id: 'MAP13', imagery: true, terrain: 'streamed' },
    { id: 'MAP14', imagery: false, terrain: 'streamed' },
    { id: 'MAP15', imagery: false, terrain: 'local' },
]) {
    test(`${id} copied program overlays Niterói parks without requiring building heights`, async ({ page }, info) => {
        // Layer registration and the local PBF do not require a live tile server.
        await page.route('https://tile.openstreetmap.org/**', route => route.abort());
        await page.route('https://s3.amazonaws.com/elevation-tiles-prod/**', route => route.abort());
        await page.goto(`/gallery/src/autk-map/${id.toLowerCase()}.html`);
        const focus = await page.locator('.task-code').innerText();
        const overlay = ["map.loadCollection('parks', { collection: parks, type: 'parks' });"];
        if (imagery) overlay.unshift("map.loadTiles('imagery', { source: TILE_SOURCES.osmLight });");
        if (terrain === 'streamed') overlay.push('map.loadTerrain({ source: TERRAIN_TILE_SOURCES.awsTerrarium });');
        if (terrain === 'local') overlay.push(`map.loadTerrain({
  source: { collection: elevation, property: 'band_1' }
});`);
        expect(focus).toBe(overlay.join('\n'));
        await page.locator('details.example-source summary').click();
        const code = page.locator('details.example-source code');
        await expect(code).toContainText(focus);
        const source = await code.innerText();
        expect(source).toContain("autoLoadLayers: { layers: ['parks'] }");

        if (terrain === 'local') {
            expect(source).toContain("geotiffFileUrl: '/data/niteroi-elevation.tif'");
            expect(source).toContain("const elevation = await db.getRaster('elevation');");
        }

        const host = info.outputPath('index.html');
        await writeFile(host, '<canvas width="960" height="540"></canvas>');
        await writeFile(info.outputPath('example.ts'), source + '\nexport { map };');
        await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
        const result = await page.evaluate(async () => {
            const url = new URL('example.ts', location.href).href;
            const { map }: { map: AutkMap } = await import(url);
            return {
                layers: map.getLayerOrder(),
                imagery: map.getTileStats('imagery')?.visible ?? false,
                terrain: !map.hasTerrain ? 'none' : map.getTerrainTileStats() ? 'streamed' : 'local',
                parks: map.getFeatureIds('parks').length,
            };
        });
        expect(result).toEqual({ layers: imagery ? ['imagery', 'parks'] : ['parks'], imagery, terrain, parks: 686 });
    });
}
