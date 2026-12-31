import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import ts from 'typescript';
import { expect, test } from '../test';

const variants = [
    ['category', 'Boroughs', 'CAT_PAIRED', 'bezirk', 'Berlin boroughs'],
    ['category-short', 'Area classes', 'CAT_PAIRED', 'size_class', 'Area classes'],
    ['sequential', 'Sequential', 'SEQ_BLUES', 'area_km2', 'Berlin quarter surface area'],
    ['diverging', 'Diverging', 'DIV_RED_BLUE', 'area_km2', 'Quarter area relative'],
];

test('MAP07 keeps the legend and both code panels in sync with each coloring', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-map/map07.html');
    await expect(page.locator('#map-status')).toHaveText('Interactive map');
    const coloring = page.getByLabel('Coloring', { exact: true });
    const legend = page.locator('[id^="autkMapLegend-"]');
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    const scripts: string[] = [];
    for (const [variant, label, palette, property, title] of variants) {
        await coloring.selectOption({ label });
        await expect(coloring).toHaveValue(variant);
        await expect(legend).toHaveCount(1);
        await expect(legend).toContainText(title);
        if (variant === 'category-short') await expect(legend).toContainText('12345678');
        const focus = await page.locator('.task-code').innerText();
        expect(focus).toContain('ColorMapInterpolator.' + palette);
        expect(focus).toContain('properties.' + property);
        expect(focus).not.toMatch(/updateRenderInfo|fetch|document/);
        await expect(code).toContainText(focus);
        const source = await code.innerText();
        expect(source).not.toMatch(/autk-db|duckdb|exampleVariant|selectOption/i);
        const script = info.outputPath(variant + '.ts');
        await writeFile(script, source + '\nexport { map, ortsteile };');
        scripts.push(script);
    }

    const program = ts.createProgram(scripts, {
        strict: true, skipLibCheck: true, noEmit: true, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    });
    expect(ts.getPreEmitDiagnostics(program).map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'))).toEqual([]);

    const host = info.outputPath('index.html');
    await writeFile(host, '<canvas width="960" height="540"></canvas>');
    for (const [variant] of variants) {
        await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
        const result = await page.evaluate(async variant => {
            const url = new URL(variant + '.ts', location.href).href;
            const { map, ortsteile }: { map: AutkMap; ortsteile: FeatureCollection } = await import(url);
            const { isColorMap, colormap } = map.layerManager.searchByLayerId('ortsteile')!.layerRenderInfo;
            const quarters = ortsteile.features.map(f => f.properties!).sort((a, b) => a.area_km2 - b.area_km2);
            return {
                active: isColorMap, domain: colormap.computedDomain, count: map.getFeatureIds('ortsteile').length,
                classes: quarters.map(q => q.size_class),
            };
        }, variant);
        expect(result.active).toBe(true);
        expect(result.count).toBe(97);
        if (variant === 'category-short') {
            const classes = ['1', '2', '3', '4', '5', '6', '7', '8'];
            expect(result.domain).toEqual(classes);
            // With 97 distinct areas, the first octile has 13 quarters and the rest have 12.
            expect(result.classes).toEqual(classes.flatMap(c => Array(c === '1' ? 13 : 12).fill(c)));
        } else if (variant === 'category') {
            expect(result.domain).toHaveLength(12);
            expect(result.domain?.[0]).toBe('Mitte');
        } else {
            expect(result.domain).toHaveLength(variant === 'sequential' ? 2 : 3);
        }
    }
});
