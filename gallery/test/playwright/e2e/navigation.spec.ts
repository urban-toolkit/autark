import { expect, test } from '../test';
import { examples, modules, sections } from '../../../catalog';
import { previousUi, previousPages } from '../../../previous-pages';

test('Gallery cards link to stable module codes and fit narrow screens', async ({ page }) => {
    await page.goto('/gallery/index.html');
    const cards = page.locator('.example-card');
    await expect(cards).toHaveCount(examples.length);
    const expected = sections.flatMap(({ id }) =>
        examples.filter(example => example.modules[0] === id).map((item, i) => {
            const code = id === 'autk-ui' ? item.id.toLowerCase() : id.slice(5) + String(i + 1).padStart(2, '0');
            return { section: id, tag: code.toUpperCase(), color: modules[id].color, path: `src/${id}/${code}.html` };
        }));
    expect(await cards.evaluateAll(items => items.map(item => ({
        section: item.closest('section')?.id,
        tag: item.querySelector('.example-code')?.textContent,
        color: getComputedStyle(item.querySelector('.example-code')!).getPropertyValue('--module-color').trim(),
        path: item.querySelector('a')?.getAttribute('href'),
    })))).toEqual(expected);

    for (const width of [1200, 901, 601, 320]) {
        await page.setViewportSize({ width, height: 850 });
        const overflow = await cards.evaluateAll(items => items.filter(item => {
            const tag = item.querySelector('.example-code')!.getBoundingClientRect();
            const labels = item.querySelector('.module-labels')!.getBoundingClientRect();
            const card = item.getBoundingClientRect();
            return tag.left < labels.right || tag.right > card.right || tag.bottom > card.bottom ||
                card.right - tag.right > 24 || card.bottom - tag.bottom > 24;
        }).map(item => item.getAttribute('data-id')));
        expect(overflow).toEqual([]);
    }

    const search = page.getByRole('searchbox');
    for (const query of ['D01', 'map01', 'MAP01']) {
        await search.fill(query);
        await expect(page.locator('.example-card:visible .example-code')).toHaveText(['MAP01']);
    }
    await page.locator('.example-card:visible a').click();
    await expect(page).toHaveURL(/\/autk-map\/map01\.html$/);
    const pageTag = page.locator('.example-modules .example-code');
    await expect(pageTag).toHaveText('MAP01');
    await expect(pageTag).toHaveCSS('--module-color', modules['autk-map'].color);
    await expect(page.locator('.example-learning li a').first()).toHaveText(/^MAP\d+ · /);
    await page.locator('.back-link').click();
    await expect(search).toHaveValue('MAP01');
});

test('Gallery bookmarks preserve the selected variant and fragment', async ({ page }) => {
    await page.goto('/gallery/' + previousPages.MAP01 + '?variant=lines#main');
    await expect(page).toHaveURL(/\/autk-map\/map01\.html\?variant=lines#main$/);
    await expect(page.getByLabel('Geometry')).toHaveValue('lines');
    await page.locator('details.example-source summary').click();
    await expect(page.locator('.example-source code')).toContainText("type: 'polylines'");
});

test('Consolidated UI lessons keep links, search codes and numerical order', async ({ page, request }) => {
    await page.goto('/gallery/index.html?module=autk-ui');
    const cards = page.locator('.example-card:visible .example-code');
    await expect(cards).toHaveCount(12);
    await expect(page.locator('#autk-ui .group-count')).toHaveText('12');
    const search = page.getByRole('searchbox');
    const ids = Array.from({ length: 12 }, (_, i) => 'UI' + String(i + 1).padStart(2, '0'));
    await expect(cards).toHaveText(ids);
    for (const [old, current] of Object.entries(previousUi)) {
        const paths = [previousPages[old]];
        if (!ids.includes(old)) paths.push('src/autk-ui/' + old.toLowerCase() + '.html');
        for (const path of paths.filter(Boolean)) {
            const response = await request.get('/gallery/' + path + '?variant=one', { maxRedirects: 0 });
            expect(response.status()).toBe(302);
            const target = /\/ui1[34]\.html$/.test(path) ? 'UI12' : current;
            expect(response.headers().location).toBe('/gallery/src/autk-ui/' + target.toLowerCase() + '.html?variant=one');
        }
        await search.fill(old);
        await expect(cards).toHaveText([ids.includes(old) ? old : /^UI1[34]$/.test(old) ? 'UI12' : current]);
        await search.fill(old.replace('UI', 'U'));
        await expect(cards).toHaveText([current]);
    }
    await search.fill('contentSizes');
    await expect(cards).toHaveText(['UI04']);
});
