import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { FeatureCollection } from 'geojson';
import { expect, test } from '../test';

test('DB06 keeps both spatial joins in the copied program without the page selector', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-db/db06.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('db.spatialQuery(');
    const focus = await page.locator('.task-code').innerText();
    const program = await code.innerText();
    expect(focus).not.toMatch(/document\.|map\./);
    expect(program).toContain(focus);
    expect(program).not.toMatch(/#select|HTMLSelectElement/);

    const legend = page.locator('[id^="autkMapLegend-"] svg text').last();
    const noiseMax = (await legend.textContent())!;
    await page.getByLabel('Complaint type').selectOption('parking');
    await expect(legend).not.toHaveText(noiseMax);
    expect(await code.innerText()).toBe(program);

    const host = info.outputPath('index.html');
    await writeFile(host, '<canvas style="width:800px;height:500px"></canvas>');
    await writeFile(info.outputPath('example.ts'), program + '\nexport { neighborhoods };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const counts = await page.evaluate(async () => {
        const url = new URL('example.ts', location.href).href;
        const { neighborhoods }: { neighborhoods: FeatureCollection } = await import(url);
        return Object.fromEntries(neighborhoods.features.map(({ properties }) =>
            [properties?.nta2020, properties?.sjoin.count]));
    });
    await expect(legend).toHaveText(noiseMax);
    expect(Object.keys(counts)).toHaveLength(38);
    // Turf point-in-polygon counts after projecting both inputs to EPSG:3395 on the 0.01 m grid.
    expect(counts.MN0101).toEqual({ noise: 19, parking: 85 });
    expect(counts.MN0401).toEqual({ noise: 28, parking: 97 });
});
