import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { Locator } from '@playwright/test';
import { csvParse } from 'd3-dsv';
import type { FeatureCollection } from 'geojson';
import { expect, test } from '../test';
import { examples } from '../../../catalog';

const lessons = examples.filter((e) => e.modules[0] === 'autk-compute');

test('Compute gallery index', async ({ page }) => {
    await page.goto('/gallery/index.html?module=autk-compute');
    await page.evaluate(({ examples, lessons }) => {
        const visible = () =>
            Array.from(document.querySelectorAll<HTMLElement>('li[data-id]:not([hidden])'), (item) => item.dataset.id);
        const filter = (id: string) => document.querySelector<HTMLButtonElement>(`[data-filter="${id}"]`)!.click();
        if (visible().length !== lessons.length || !visible().includes('COMPUTE14')) throw new Error('Missing Compute card');
        filter('all');
        const groups = Array.from(document.querySelectorAll('.example-group'), (group) => group.id);
        const expected = ['autk-db', 'autk-compute', 'autk-map', 'autk-plot', 'autk-ui'];
        if (
            groups.join() !== expected.join() ||
            visible().length !== examples.length ||
            new Set(visible()).size !== examples.length
        )
            throw new Error('Expected one card per example across five modules');
        for (const [index, id] of expected.entries()) {
            filter(id);
            const cards = visible();
            const featured = examples.filter((item) => item.modules[0] === id);
            if (
                !cards.includes(['DB05', 'COMPUTE01', 'MAP03', 'PLOT07', 'UI02'][index]) ||
                cards.join() !== featured.map((item) => item.id).join() ||
                document.querySelector('.example-group:not([hidden])')?.id !== id
            )
                throw new Error('Incorrect featured module: ' + id);
        }
        filter('all');
        const search = document.querySelector<HTMLInputElement>('#example-search')!;
        search.value = 'autk-map autk-db';
        search.dispatchEvent(new Event('input'));
        if (!visible().includes('DB05') || !visible().includes('MAP03')) throw new Error('Supporting module search');
        filter('autk-compute');
        search.value = 'k-means';
        search.dispatchEvent(new Event('input'));
        if (!visible().includes('COMPUTE09') || visible().includes('COMPUTE05')) throw new Error('Compute topic search');
    }, { examples, lessons });
});

for (const example of lessons) {
    test(example.id + ' · ' + example.title, async ({ page }) => {
        await page.goto('/gallery/' + example.path);
        // City imports can outlast a short polling loop. Let Playwright enforce
        // the page deadline and surface application errors as soon as they occur.
        await page.locator('[data-example-status]:is([data-state="ready"], [data-state="error"])')
            .waitFor({ state: 'attached' });
        await page.evaluate(async ({ example, lessons }) => {
            const check = (ok: boolean, reason: string) => {
                if (!ok) throw new Error(example.id + ' · ' + reason);
            };
            async function ready() {
                const status = document.querySelector<HTMLElement>('[data-example-status]')!;
                for (let i = 0; i < 400 && status.dataset.state !== 'ready'; i++) {
                    if (status.dataset.state === 'error') throw new Error(example.id + ' · ' + status.textContent);
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                check(status.dataset.state === 'ready', status.textContent!);
                return document.querySelector('#results strong')?.textContent ?? status.textContent!;
            }
            async function change(id: string, index = 1) {
                const select = document.querySelector<HTMLSelectElement>('#' + id)!;
                check(!select.disabled, id + ' is disabled');
                select.selectedIndex = index;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                return ready();
            }
            const initial = await ready();
            check(document.querySelector('.introduction .eyebrow')?.textContent === 'autk-compute', 'Wrong module heading');
            for (const link of document.querySelectorAll<HTMLAnchorElement>('.example-learning li a')) {
                check(lessons.some(item => link.pathname.endsWith('/' + item.path)), 'Unrelated module');
            }
            const code = document.querySelector('details.example-source') as HTMLDetailsElement;
            const shown = new Promise((resolve) => code.addEventListener('toggle', resolve, { once: true }));
            code.open = true;
            await shown;
            check(Boolean(document.querySelector('.task-code')?.textContent?.trim()), 'Missing API excerpt');
            check(code.textContent!.includes('@urban-toolkit/autk-compute'), 'Missing runnable source');
            const value = (s: string) => Number.parseFloat(s.replace(/[$,]/g, ''));
            switch (example.id) {
                case 'COMPUTE01':
                case 'COMPUTE02':
                case 'COMPUTE03':
                case 'COMPUTE04':
                    check(initial === 'Interactive map' && !!document.querySelector('canvas'), 'Map did not initialize');
                    break;
                case 'COMPUTE05':
                    check(initial === '3,765 street points', 'Expected named street samples');
                    check(!document.querySelector('select'), 'Inspect the points directly on the map');
                    check(document.querySelector('#street')?.textContent === 'Church Street', 'Missing initial street');
                    break;
                case 'COMPUTE06': {
                    const focus = document.querySelector('.task-code')!.textContent!.trim();
                    check(focus.includes('scene.run(') && focus.includes("type: 'directions', directions: sunDirections"),
                        'Highlight directional shadow mapping');
                    check(!/season|tilt|reduceFeatureRuns|document\./.test(code.textContent!), 'Keep the standalone calculation focused');
                    check(code.textContent!.replace(/\s+/g, ' ').includes(focus.replace(/\s+/g, ' ')), 'Missing shadow calculation');
                    const total = value(await change('season'));
                    const continuous = value(await change('measure'));
                    check(continuous > 0 && continuous <= total && total <= 360, 'Invalid shade duration');
                    break;
                }
                case 'COMPUTE07': {
                    check(!initial && !document.querySelector('#ranking tbody tr'), 'Start without a viewpoint');
                    check((await change('site')) === '25', 'Expected visible buildings at Bowling Green');
                    const focus = document.querySelector('.task-code')!.textContent!.trim();
                    check(focus.includes("coverage: 'tile-pixels'") && focus.split('\n').length === 4, 'Focus on pixel coverage');
                    check(code.textContent!.includes(focus) && !/AutkDb|AutkMap|document\./.test(code.textContent!), 'Standalone render');
                    check((await change('site', 2)) === '71', 'Expected visible buildings at Battery Park');
                    check((await change('level')) === '85', 'Expected more buildings at 20 m');
                    check(document.querySelector('#ranking tbody tr')?.textContent?.includes('Castle Clinton'), 'Expected Castle Clinton');
                    await change('level', 0);
                    check((await change('site', 0)) === initial, 'Clear the viewpoint');
                    break;
                }
                case 'COMPUTE08': {
                    const cells = Array.from(document.querySelectorAll<HTMLButtonElement>('.grid button'));
                    check(cells.length === 72 && value(initial) === 1000, 'Missing crash records');
                    const focus = document.querySelector('.task-code')!.textContent!;
                    check(focus.includes("groupBy: 'period'") && focus.includes("type: 'collection'") &&
                        !focus.includes('metric'), 'Compare the two scopes without page controls');
                    check(document.querySelector('#period')!.textContent === 'Brooklyn · 16:00–18:00', 'Initial peak');
                    check(Array.from(document.querySelectorAll('#results dd'), d => d.textContent).join() === '43,25,6,5', 'Initial counts');
                    cells[0].click();
                    check(document.querySelector('#period')!.textContent === 'Bronx · 00:00–02:00', 'Cell selection');
                    check((await change('metric')) === '653', 'Injury total');
                    check(cells[0].getAttribute('aria-pressed') === 'true' && cells[0].textContent === '7', 'Keep selected interval');
                    break;
                }
                case 'COMPUTE09': {
                    check(value(initial) === 135486, 'Filtered trip count');
                    check(document.querySelectorAll('#profiles button').length === 4, 'Trip profiles');
                    check(document.querySelectorAll('#parallel path.autkMark').length === 4, 'Cluster means');
                    break;
                }
                case 'COMPUTE10':
                    check(value(initial) === 115457, 'Training rides');
                    check(document.querySelector('#size')!.textContent === '28,793 test rides', 'Test rides');
                    check(document.querySelectorAll('#models button').length === 3, 'Compare three regressions');
                    break;
                case 'COMPUTE11': {
                    check(value(initial) === 17024, 'JFK trips');
                    check(value(await change('airport')) === 16877, 'LaGuardia trips');
                    await change('span');
                    check(document.querySelector('#shared strong')!.textContent === '0', 'Disjoint hours');
                    check(value(await change('days')) === 13971, 'Weekday trips');
                    break;
                }
                case 'COMPUTE15': {
                    check(initial === '0.1197' && document.querySelector('#trips')?.textContent === '15,000', 'Pickup sample');
                    check(await change('bandwidth') === '0.0627', '500 m peak');
                    check(await change('bandwidth', 2) === '0.0453', '1000 m peak');
                    check(document.querySelector('#mass')?.textContent === '99.3%', 'Mass inside the grid');
                    check(await change('bandwidth', 0) === initial, 'Restore 200 m peak');
                    break;
                }
                case 'COMPUTE16': {
                    check(document.querySelector('#longer')?.textContent === '103', 'Longer walks');
                    check(document.querySelector('#changed')?.textContent === '39', 'Pharmacy switches');
                    check(initial === '472' && await change('bridge') === '511', 'Riedenburg catchment');
                    check(await change('bridge', 0) === initial, 'Restore crossing');
                    break;
                }
                case 'COMPUTE17': {
                    const baseline = value(document.querySelector('#baseline')!.textContent!);
                    check(value(initial) < baseline && value(initial) > 0, 'Logistic Brier score');
                    const ridge = await change('model');
                    check(value(ridge) < baseline && ridge !== initial, 'Ridge Brier score');
                    check((await change('predictors')) !== ridge, 'Peak hour predictor');
                    check(code.textContent!.includes('model.predict('), 'Missing classifier prediction');
                    // Playwright collects coverage before closing the page. Exercise teardown explicitly.
                    const chart = document.querySelector('#chart svg, #chart canvas');
                    check(!!chart, 'Missing prediction chart');
                    window.dispatchEvent(new PageTransitionEvent('pagehide'));
                    check(!chart!.isConnected, 'Prediction chart survived disposal');
                    break;
                }
                case 'COMPUTE14': {
                    check(initial === '0.7204' && document.querySelector('#probability')?.textContent === '0.001', 'Fare clustering or upper-tail p-value');
                    check((await change('links')) === '0.6386', 'Diagonal neighbors');
                    check((await change('measure')) === '0.5320', 'Duration clustering');
                    check((await change('links', 0)) === '0.6358', 'Edge neighbors');
                    check(!!document.querySelector('#chart svg, #chart canvas'), 'Missing spatial lag plot');
                    break;
                }
                case 'COMPUTE13': {
                    check(initial === '97 ZIP codes' && document.querySelector('#total')?.textContent === '12,067', 'Eligible profiles');
                    check(document.querySelectorAll('#ranking button').length === 8, 'Expected both rankings');
                    check(document.querySelector('#score')?.textContent === '0.906', 'Closest match for 11205');
                    check(!document.querySelector('select'), 'Choose a reference on the map');
                    break;
                }
                case 'COMPUTE12': {
                    const ranking = () => Array.from(document.querySelectorAll('#ranking tbody tr'), row =>
                        Array.from(row.querySelectorAll('td'), cell => cell.textContent!));
                    const east = ranking();
                    check(initial === '96.3%' && east.length === 6, 'East River sight lines');
                    check(east[0].join() === '55 Water Street,1.3%,31.1%', 'First and all hits per building');
                    check(east.every(([, first, all]) => value(first) <= value(all)), 'First-hit subset');
                    const top = document.querySelector<HTMLButtonElement>('#ranking button')!;
                    top.click();
                    check(top.getAttribute('aria-pressed') === 'true', 'Highlight a ranked building');
                    top.click();
                    check(top.getAttribute('aria-pressed') === 'false', 'Clear building highlight');
                    check(await change('rule') === initial && ranking()[0][1] === '3.6%', 'Stable blocked ray count');
                    check(await change('shore') === '99.3%', 'Hudson River first hits');
                    check(await change('rule', 0) === '99.3%' && ranking()[0][2] === '37.4%', 'Hudson River all hits');
                    check(await change('shore', 2) === '96.1%' && ranking()[0][2] === '21.0%', 'The Battery');
                    await change('rule');
                    check(await change('rule', 0) === '96.1%', 'The Battery first and all hits');
                    check(await change('shore', 0) === initial && ranking().join() === east.join(), 'Restore East River');
                    break;
                }
            }
        }, { example, lessons });
    });
}

test('COMPUTE01 keeps one map across inputs and computes neighborhood compactness without DB or Map', async ({ page, request }, info) => {
    await page.goto('/gallery/src/autk-compute/compute01.html');
    const input = page.getByLabel('Input', { exact: true });
    const legend = page.locator('.map-stage [id^="autkMapLegend-"]');
    const attribution = page.locator('.map-stage .autk-map-attribution');
    const status = page.locator('[data-example-status]');
    await expect(status).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await page.locator('details.example-source summary').click();
    const focus = await page.locator('.task-code').innerText();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(focus);
    const source = await code.innerText();
    expect(focus.split('\n').length).toBeLessThanOrEqual(4);
    expect(source).not.toMatch(/AutkDb|AutkMap|duckdb|document\./);

    for (const variant of ['polygons', 'roads', 'polygons']) {
        if (await input.inputValue() !== variant) await input.selectOption(variant);
        await expect(status).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
        await expect(legend).toHaveCount(1);
        await expect(attribution).toHaveCount(1);
        await expect(code).toHaveText(source);
        if (variant === 'roads') {
            await expect(attribution).toContainText('OpenStreetMap');
            await expect(legend).toContainText('Road length (projected m)');
            // Double-precision sums of within-part edges for the 725 local road features.
            await expect(legend.locator('svg text')).toHaveText(['1.02', '722.06']);
        } else {
            await expect(attribution).toContainText('NYC Planning');
            await expect(legend).toContainText('Neighborhood compactness');
            await expect(legend.locator('svg text')).toHaveText(['0.0623', '0.791']);
        }
    }

    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), source);
    const table = page.waitForEvent('console', message => message.type() === 'table');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const rows = await (await table).args()[0].jsonValue() as { neighborhood: string; compactness: number }[];
    const { features }: FeatureCollection = await (await request.get('/data/mnt_neighs.geojson')).json();
    expect(rows).toHaveLength(38);
    const results = new Map(rows.map(row => [row.neighborhood, row.compactness]));
    for (const { properties } of features) {
        const expected = 4 * Math.PI * properties!.shape_area / properties!.shape_leng ** 2;
        expect(results.get(properties!.ntaname)).toBeCloseTo(expected, 6);
    }
});

test('COMPUTE02 measures sky in a single upward view per street segment', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/gallery/src/autk-compute/compute02.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    const legend = page.locator('.map-stage [id^="autkMapLegend-"]');
    await expect(legend).toContainText('Visible sky (%)');
    await expect(legend.locator('svg text')).toHaveText(['0.00', '100.00']);
    const credit = page.locator('.autk-map-attribution');
    await expect(credit).toContainText('OpenStreetMap');
    await expect.poll(() => credit.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.locator('details.example-source summary').click();
    const focus = await page.locator('.task-code').innerText();
    expect(focus).toContain('directions: 1, pitchDeg: 90');
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(focus);
    const source = await code.innerText();
    expect(source).not.toMatch(/AutkMap|document\./);

    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), source);
    const table = page.waitForEvent('console', message => message.type() === 'table');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const rows = await (await table).args()[0].jsonValue() as { osmWay: number; skyPercent: number }[];
    const results = new Map(rows.map(row => [row.osmWay, row.skyPercent]));
    expect(results.size).toBe(725);
    expect(rows.every(row => row.skyPercent >= 0 && row.skyPercent <= 100)).toBe(true);
    // CPU ray-triangle intersections at 64 × 64 pixel centers in the same 90° upward view.
    // Allow small differences at rasterized edges between GPUs.
    const clearPixels = new Map([[5668999, 1738], [5669633, 303], [5670108, 0], [555270648, 4042]]);
    for (const [way, count] of clearPixels) {
        expect(Math.abs(results.get(way)! - 100 * count / 4096)).toBeLessThan(0.1);
    }
});

test('COMPUTE03 scores window views, restores the overview and reproduces the mean outside the Gallery', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute03.html');
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 30000 });
    const canvas = page.locator('canvas').first();
    const reset = page.getByRole('button', { name: 'Back to overview' });
    const score = page.locator('#info-score');
    const legend = page.locator('.map-stage [id^="autkMapLegend-"]');
    await expect(reset).toBeDisabled();
    await expect(page.locator('#weights')).toHaveText('Water 20% · Parks 35% · Sky 45%');

    // Locations on the fitted 1200 × 900 overview, before and after framing a facade.
    await canvas.dblclick({ position: { x: 393, y: 280 } });
    await expect(page.locator('#info-title')).toHaveText('New York Stock Exchange');
    await expect(score).toHaveText('0.014', { timeout: 15000 });
    await expect(legend).toContainText('Window view score');
    await reset.click();
    await expect(score).toHaveText('—');
    await expect(legend).toBeHidden();
    await canvas.dblclick({ position: { x: 380, y: 502 } });
    await expect(page.locator('#info-title')).toHaveText('Battery Maritime Building');
    await expect(page.locator('#info-count')).toHaveText('1,370', { timeout: 15000 });
    await expect(legend).toHaveCount(1);
    await expect(page.locator('.autk-map-attribution')).toContainText('OpenStreetMap');
    const mean = Number(await score.innerText());
    const visibility = await page.locator('#info-water, #info-parks, #info-sky').allTextContents();
    for (const width of [920, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const overflow = await page.locator('#plot h3, #plot dd, .autk-map-attribution').evaluateAll(elements =>
            elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.textContent));
        expect(overflow).toEqual([]);
    }

    await page.locator('details.example-source summary').click();
    await expect(page.locator('.task-code')).toContainText("strategy: { type: 'building-windows', floors: 10 }");
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('console.table');
    const source = await code.innerText();
    expect(source).not.toMatch(/AutkMap|AutkDb|document\./);
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), source);
    const table = page.waitForEvent('console', message => message.type() === 'table');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    type Row = { window: number; water: number; parks: number; sky: number; score: number };
    const rows = await (await table).args()[0].jsonValue() as Row[];
    expect(rows).toHaveLength(1370);
    expect(new Set(rows.map(row => row.window)).size).toBe(rows.length);
    // Horizontal samples can see sky only in the upper half of each image.
    expect(rows.every(r => r.sky >= 0 && r.sky <= 0.5)).toBe(true);
    const average = (key: keyof Row) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    const shares = [average('water'), average('parks'), average('sky')];
    // The ground mask must leave the waterfront and parks visible.
    expect(shares[0]).toBeCloseTo(0.1764, 3);
    expect(shares[1]).toBeCloseTo(0.00735, 3);
    expect(shares[2]).toBeCloseTo(0.3741, 3);
    expect(visibility).toEqual(shares.map(value => (100 * value).toFixed(1) + '%'));
    expect(rows.every(r => Math.abs(r.score - (20 * r.water + 35 * r.parks + 45 * r.sky) / 100) < 1e-10)).toBe(true);
    expect(average('score')).toBeCloseTo(mean, 3);
});

test('COMPUTE04 keeps only the latest observer and ignores late results after clearing', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute04.html');
    const canvas = page.locator('canvas').first();
    const status = page.locator('#map-status');
    const legend = page.locator('.map-stage [id^="autkMapLegend-"]');
    await expect(status).toHaveText('Interactive map', { timeout: 30000 });
    await expect(legend).toBeHidden();
    await expect(page.locator('.autk-map-attribution')).toContainText('OpenStreetMap');

    // Delay delivery of one actual WebGPU result, without replacing its data or the next run.
    const module = info.outputPath('compute.ts');
    await writeFile(module, "export { ComputeRender } from '@urban-toolkit/autk-compute';");
    const holdNext = () => page.evaluateHandle(async url => {
        const { ComputeRender } = await import(url);
        const run = ComputeRender.prototype.run;
        let release!: () => void;
        let held = false;
        const gate = new Promise<void>(resolve => { release = resolve; });
        ComputeRender.prototype.run = async function (...args: unknown[]) {
            ComputeRender.prototype.run = run;
            const result = await run.apply(this, args);
            held = true;
            await gate;
            return result;
        };
        return { ready: () => held, release };
    }, '/' + relative(process.cwd(), module).split(sep).join('/'));

    // NYSE (31 heights) and Lower Manhattan Hospital (8) in the fitted 1200 × 900 viewport.
    const stock = { position: { x: 553, y: 260 } };
    const hospital = { position: { x: 715, y: 147 } };
    const first = await holdNext();
    await canvas.dblclick(stock);
    await page.waitForFunction(handle => handle.ready(), first);
    await canvas.dblclick(hospital);
    await expect(status).toHaveText('24 visible buildings · 288 views', { timeout: 15000 });
    await first.evaluate(handle => handle.release());
    await expect(status).toHaveText('24 visible buildings · 288 views');
    await expect(legend).toContainText('Visible in sampled views (%)');
    await expect(legend.locator('svg text')).toHaveText(['0.00', '100.00']);
    await canvas.dblclick(hospital);
    await expect(status).toHaveText('Interactive map');
    await expect(legend).toBeHidden();

    const pending = await holdNext();
    await canvas.dblclick(stock);
    await page.waitForFunction(handle => handle.ready(), pending);
    await canvas.dblclick(stock);
    await expect(status).toHaveText('Interactive map');
    await pending.evaluate(handle => handle.release());
    await expect(legend).toBeHidden();
    await expect(status).toHaveText('Interactive map');
});

test('COMPUTE04 reports per-building sample ratios from the Battery Maritime Building roof', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute04.html');
    await expect(page.locator('#map-status')).toHaveText('Interactive map', { timeout: 30000 });
    await page.locator('canvas').first().dblclick({ position: { x: 542, y: 466 } });
    await expect(page.locator('#map-status')).toHaveText('42 visible buildings · 324 views', { timeout: 15000 });
    await page.setViewportSize({ width: 390, height: 900 });
    const credit = page.locator('.autk-map-attribution');
    await expect.poll(() => credit.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.locator('details.example-source summary').click();
    const focus = await page.locator('.task-code').innerText();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(focus);
    const source = await code.innerText();
    expect(source).not.toMatch(/AutkDb|AutkMap|objectIdProperty|document\./);
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), source);
    const table = page.waitForEvent('console', message => message.type() === 'table');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const rows = await (await table).args()[0].jsonValue() as { autkId: number; sampleRatio: number }[];
    expect(new Set(rows.map(row => row.autkId)).size).toBe(40);
    const hits = rows.map(row => row.sampleRatio * 36);
    expect(hits.every(n => n > 0 && Math.abs(n - Math.round(n)) < 1e-8)).toBe(true);
    expect(Math.max(...hits)).toBeCloseTo(17);
});

async function mapPixels(canvas: Locator, locations: [number, number][]) {
    const image = await canvas.screenshot({ scale: 'css' });
    return canvas.page().evaluate(async ({ png, locations }) => {
        const frame = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
        const ctx = new OffscreenCanvas(frame.width, frame.height).getContext('2d')!;
        ctx.drawImage(frame, 0, 0);
        frame.close();
        return locations.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    }, { png: image.toString('base64'), locations });
}

test('COMPUTE05 traces clear, blocked and antenna-only views on a single click', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute05.html');
    const canvas = page.locator('canvas').first();
    const street = page.locator('#street');
    const profile = page.locator('#profile');
    const results = page.locator('.metric-list dd');
    await expect(street).toHaveText('Church Street', { timeout: 30000 });
    // Independent CPU ray/triangle intersections on the projected mesh, from 1.5 m above each named street.
    await expect(page.locator('.key b')).toHaveText(['1,033', '251', '2,481']);
    await expect(results).toHaveText(['Blocked at 67 m', 'Visible']);
    await expect(page.locator('#obstruction')).toHaveText('Oculus');
    await expect(profile).toHaveAccessibleName(/302 m horizontally.*Roof blocked, antenna visible/);

    // Check the water and park fills in the same frame as the street observations.
    const colors = await mapPixels(canvas, [[490, 408], [318, 394]]);
    expect(colors).toEqual([[184, 222, 245, 255], [213, 234, 203, 255]]);

    // Coordinates on the fitted map in the gallery's 1200 × 900 viewport.
    await canvas.click({ position: { x: 301, y: 215 } });
    await expect(street).toHaveText('West Street');
    await expect(results).toHaveText(['Visible', 'Visible']);
    await expect(profile).toHaveAccessibleName(/Roof visible, antenna visible/);
    await expect(page.locator('#obstruction')).toHaveText('Both sight lines are clear.');

    await canvas.click({ position: { x: 417, y: 180 } });
    await expect(street).toHaveText('Broadway');
    await expect(results).toHaveText(['Blocked at 80 m', 'Blocked at 91 m']);
    await expect(profile).toHaveAccessibleName(/Roof blocked, antenna blocked/);
    await expect(page.locator('#obstruction')).toHaveText('22 Cortlandt Street');

    await canvas.click({ position: { x: 549, y: 127 } });
    await expect(street).toHaveText('Park Row');
    await expect(results).toHaveText(['Blocked at 396 m', 'Visible']);
    await expect(page.locator('#obstruction')).toHaveText('Woolworth Building');
    await expect(page.locator('.autk-map-attribution')).toHaveCount(1);
    await page.setViewportSize({ width: 320, height: 900 });
    await expect.poll(() => page.locator('#map-help').evaluate(el =>
        el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(street).toHaveText('Park Row');
});

test('COMPUTE05 standalone ray reaches the Oculus at the same distance as the map', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute05.html');
    await expect(page.locator('#roof')).toHaveText('Blocked at 67 m', { timeout: 30000 });
    const summary = page.locator('details.example-source summary');
    await expect(summary).toHaveText('Minimal runnable example');
    await summary.click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText(/ComputeRaycast/);
    const source = await code.innerText();
    const focus = await page.locator('.task-code').innerText();
    expect(source.replace(/\s+/g, ' ')).toContain(focus.replace(/\s+/g, ' '));
    expect(source).not.toMatch(/AutkMap|AutkDb|document\.|choice\(/);
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), source);
    const output = page.waitForEvent('console', message => message.type() === 'log' && Number.isFinite(Number(message.text())));
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    // The CPU reference for the Church Street ray is 66.6982 m.
    expect(Number((await output).text())).toBeCloseTo(66.6982, 2);
});

test('COMPUTE06 shows the shade scale over land, parks and water', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute06.html');
    const canvas = page.locator('canvas').first();
    const mean = page.locator('#results strong');
    await expect(mean).toHaveText('138 min', { timeout: 30000 });
    const ramp = page.locator('#shade-ramp');
    await expect(ramp).toBeVisible();
    const gradient = await ramp.evaluate(el => getComputedStyle(el).backgroundImage);
    expect(gradient).toContain('rgb(255, 191, 50)');
    expect(gradient).toContain('rgb(16, 41, 88)');

    // Sample each background layer and the sunniest street color in the June overview.
    const colors = await mapPixels(canvas, [[566, 165], [323, 393], [496, 409], [277, 324]]);
    expect(colors).toEqual([
        [244, 244, 242, 255], [213, 234, 203, 255], [184, 222, 245, 255], [255, 191, 50, 255],
    ]);
    await page.locator('#season').selectOption('December solstice');
    await expect(mean).toHaveText('251 min');
    await page.locator('#measure').selectOption('Longest stretch');
    await expect(mean).toHaveText('223 min');
    expect(await mapPixels(canvas, [[270, 149]])).toEqual([[16, 41, 88, 255]]);
    await expect(ramp).toHaveCSS('background-image', gradient);
});

test('COMPUTE06 measures total and continuous shade on Fletcher Street outside the gallery', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute06.html');
    const summary = page.locator('details.example-source summary');
    await expect(summary).toHaveText('Minimal runnable example');
    await summary.click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('ComputeRender');
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), await code.innerText());
    const output = page.waitForEvent('console', message => message.type() === 'log' && message.text().includes('totalMinutes'));
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    // The full district has six shaded samples, four sunny samples, then fourteen shaded samples.
    expect(await (await output).args()[0].jsonValue()).toEqual({ totalMinutes: 300, longestMinutes: 210 });
});

test('COMPUTE07 colors buildings from a chosen viewpoint and reports standalone pixel counts', async ({ page }, info) => {
    await page.goto('/gallery/src/autk-compute/compute07.html');
    const rows = page.locator('#ranking tbody tr');
    const canvas = page.locator('canvas').first();
    const site = page.locator('#site');
    await expect(site).toBeEnabled({ timeout: 30000 });
    await expect(site).toHaveValue('');
    await expect(page.locator('#hint')).toBeVisible();
    await expect(rows).toHaveCount(0);
    await canvas.click({ position: { x: 250, y: 340 } });
    await expect(site).toHaveValue('map');
    await expect(rows).toHaveCount(61);
    await page.locator('#level').selectOption('20 m');
    await expect(rows).toHaveCount(67);
    await page.locator('#level').selectOption('2 m');
    await site.selectOption('Bowling Green');
    await expect(rows).toHaveCount(25);
    await expect(page.locator('#ranking [aria-pressed="true"]')).toHaveCount(0);
    await canvas.click({ position: { x: 332, y: 341 } });
    await expect(page.locator('[data-example-status]')).toContainText('outside a building');
    await expect(site).toHaveValue('Bowling Green');
    // These buildings occupy 79,930 and 77,079 pixels out of 8 × 256 × 256 at Bowling Green.
    const larger = ['Building 42456029', '15.2%', '4 / 8'];
    const moreViews = ['Building 278053478', '14.7%', '5 / 8'];
    await expect(rows.first().locator('td')).toHaveText(larger);
    await expect(rows.nth(1).locator('td')).toHaveText(moreViews);
    const roofs: [number, number][] = [[332, 341], [299, 297]];
    // The roofs fall into two different coverage bands. Sorting never changes their colors.
    const navy = [18, 53, 74, 255];
    const teal = [4, 113, 108, 255];
    const orange = [203, 100, 45, 255];
    expect(await mapPixels(canvas, [...roofs, [316, 321], [465, 390], [250, 340]])).toEqual([
        navy, teal, [16, 85, 195, 255], [184, 222, 245, 255], [213, 234, 203, 255],
    ]);

    await page.locator('#views').press('Enter');
    await expect(page.locator('th[aria-sort="descending"]')).toHaveText('Views');
    await expect(rows.first().locator('td')).toHaveText(moreViews);
    expect(await mapPixels(canvas, roofs)).toEqual([navy, teal]);
    await rows.nth(1).locator('td').last().click();
    await expect(rows.nth(1).getByRole('button')).toHaveAttribute('aria-pressed', 'true');
    expect(await mapPixels(canvas, roofs)).toEqual([orange, teal]);
    await rows.first().getByRole('button').press('Enter');
    await expect(page.locator('#ranking [aria-pressed="true"]')).toHaveText(moreViews[0]);
    await page.locator('#views').click();
    await expect(page.locator('th[aria-sort="ascending"]')).toHaveText('Views');
    await expect(rows.first().locator('td').last()).toHaveText('1 / 8');
    await page.locator('#coverage').click();
    await expect(rows.first().locator('td')).toHaveText(larger);
    await expect(page.locator('#ranking [aria-pressed="true"]')).toHaveText(moreViews[0]);
    await rows.nth(1).getByRole('button').press('Enter');
    expect(await mapPixels(canvas, roofs)).toEqual([navy, teal]);

    await site.selectOption('');
    await expect(page.locator('#hint')).toBeVisible();
    await expect(rows).toHaveCount(0);
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + 250, box.y + 340);
    await page.mouse.down();
    await page.mouse.move(box.x + 268, box.y + 355, { steps: 5 });
    await page.mouse.up();
    await expect(site).toHaveValue('');

    const summary = page.locator('details.example-source summary');
    await expect(summary).toHaveText('Minimal runnable example');
    await summary.click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('ComputeRender');
    const host = info.outputPath('index.html');
    await writeFile(host, '<body><script type="module" src="./example.ts"></script></body>');
    await writeFile(info.outputPath('example.ts'), await code.innerText());
    const output = page.waitForEvent('console', message => message.type() === 'table');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const counts = await (await output).args()[0].jsonValue();
    expect(counts).toHaveLength(8);
    for (const { visiblePixels, totalPixels, fraction } of counts) {
        expect(totalPixels).toBe(8 * 64 * 64);
        expect(visiblePixels).toBeGreaterThan(0);
        expect(fraction).toBe(visiblePixels / totalPixels);
    }
});

test('COMPUTE08 matches the crash sample across metrics, scrolling and the copied program', async ({ page, request }, info) => {
    const response = await request.get('/data/nyc-collisions-sample.csv');
    const rows = csvParse(await response.text());
    const boroughs = ['BRONX', 'BROOKLYN', 'MANHATTAN', 'QUEENS', 'STATEN ISLAND', 'Unknown'];
    const fields = ['', 'number_of_persons_injured', 'number_of_pedestrians_injured', 'number_of_cyclist_injured'];
    const expected = fields.map(() => Array<number>(72).fill(0));
    for (const row of rows) {
        const [hour, minute] = row.crash_time.split(':').map(Number);
        const cell = boroughs.indexOf(row.borough || 'Unknown') * 12 + Math.floor((hour * 60 + minute) / 120);
        fields.forEach((field, i) => { expected[i][cell] += field ? Number(row[field]) : 1; });
    }
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto('/gallery/src/autk-compute/compute08.html');
    const buttons = page.locator('.grid button');
    await expect(buttons).toHaveCount(72);
    const chart = page.locator('#chart');
    const labels = page.locator('.grid b');
    await chart.evaluate(el => { el.scrollLeft = 0; });
    const left = await labels.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
    await chart.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    expect(await chart.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    expect(await labels.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left))).toEqual(left);
    await buttons.last().click();
    await expect(page.locator('#period')).toHaveText('Unknown · 22:00–24:00');
    await expect(page.locator('#highlighted')).toHaveText('1 report highlighted');
    await expect(page.locator('#results dd')).toHaveText(['1', '0', '0', '0']);

    for (const index of [0, 1, 2, 3, 0]) {
        await page.selectOption('#metric', { index });
        const counts = expected[index];
        const total = counts.reduce((a, b) => a + b, 0);
        await expect(page.locator('#results strong')).toHaveText(total.toLocaleString('en-US'));
        await expect(page.locator('#peak')).toHaveText(String(Math.max(...counts)));
        await expect(buttons).toHaveText(counts.map(String));
        await expect(buttons.last()).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#highlighted')).toHaveText(index === 0 ? '1 report highlighted' : '0 reports highlighted');
        await expect(page.locator('#results [aria-current="true"] dd')).toHaveText(String(counts[71]));
        await expect(page.locator('#share')).toContainText((100 * counts[71] / total).toFixed(1) + '%');
        const minimum = await buttons.evaluateAll(nodes => {
            function luminance(rgb: string) {
                const [r, g, b] = rgb.match(/\d+/g)!.map(n => Number(n) / 255)
                    .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            }
            return Math.min(...nodes.map(node => {
                const style = getComputedStyle(node);
                const a = luminance(style.color), b = luminance(style.backgroundColor);
                return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            }));
        });
        expect(minimum).toBeGreaterThanOrEqual(4.5);
    }

    const summary = page.locator('details.example-source summary');
    await expect(summary).toHaveText('Minimal runnable example');
    await summary.click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('gpgpuPipeline');
    const source = await code.innerText();
    expect(source).not.toMatch(/document\.|choice\(|study\(/);
    const host = info.outputPath('index.html');
    await writeFile(host, '<script type="module" src="./example.ts"></script>');
    await writeFile(info.outputPath('example.ts'), source);
    const output: string[] = [];
    page.on('console', message => { if (message.type() === 'log') output.push(message.text()); });
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    await expect.poll(() => output).toContain('Total 653');
    expect(output).toEqual(expect.arrayContaining([
        'BRONX 124', 'BROOKLYN 201', 'MANHATTAN 103', 'QUEENS 192', 'STATEN ISLAND 21', 'Unknown 12',
    ]));
});

test('COMPUTE08 links a crash to all mapped reports in its interval and filters them by injury type', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute08.html');
    const canvas = page.locator('#crashes');
    const mapped = page.locator('#mapped');
    const highlighted = page.locator('#highlighted');
    const cells = page.locator('.grid button');
    await expect(mapped).toHaveText('975 mapped reports');
    await expect(highlighted).toHaveText('43 reports highlighted');
    // Two isolated reports on opposite sides of the city, in the same two-hour interval.
    const points: [number, number][] = [[322, 26], [284, 249]];
    const teal = [124, 171, 180, 255], orange = [244, 116, 33, 255];
    expect(await mapPixels(canvas, points)).toEqual([teal, orange]);

    // The northernmost report is in the Bronx at 17:17 local time.
    await canvas.click({ position: { x: 322, y: 26 } });
    await expect(page.locator('#period')).toHaveText('Bronx · 16:00–18:00');
    await expect(cells.nth(8)).toHaveAttribute('aria-pressed', 'true');
    await expect(highlighted).toHaveText('21 reports highlighted');
    expect(await mapPixels(canvas, points)).toEqual([orange, teal]);

    await cells.first().click();
    await expect(page.locator('[data-metric="reports"] dd')).toHaveText('10');
    await expect(highlighted).toHaveText('9 reports highlighted');
    await cells.nth(20).press('Enter');
    await expect(page.locator('#period')).toHaveText('Brooklyn · 16:00–18:00');
    expect(await mapPixels(canvas, points)).toEqual([teal, orange]);

    // Counts in the matrix are people. Each point represents one report, even with multiple injuries.
    for (const [metric, visible, selected, injured] of [
        ['people', 481, 24, 25], ['pedestrians', 115, 6, 6], ['cyclists', 69, 5, 5],
    ] as const) {
        await page.selectOption('#metric', metric);
        await expect(mapped).toHaveText(visible + ' mapped reports');
        await expect(highlighted).toHaveText(selected + ' reports highlighted');
        await expect(cells.nth(20)).toHaveAttribute('aria-pressed', 'true');
        await expect(cells.nth(20)).toHaveText(String(injured));
    }
    const land = [250, 250, 247, 255];
    expect(await mapPixels(canvas, points)).toEqual([land, land]);
    await page.selectOption('#metric', 'reports');
    expect(await mapPixels(canvas, points)).toEqual([teal, orange]);
});

test('COMPUTE09 compares fixed trip clusters by neighborhood, endpoint and pickup hour', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute09.html');
    const profiles = page.locator('#profiles button');
    const chart = page.locator('#chart');
    const canvas = page.locator('#locations');
    const tooltip = page.getByRole('tooltip');
    const area = page.locator('#area');
    const counts = profiles.locator('span');
    // Reference values from a separate CPU fit on the January 2013 TaxiVis sample.
    const city = ['42,162 · 31.1%', '48,525 · 35.8%', '26,793 · 19.8%', '18,006 · 13.3%'];
    await expect(counts).toHaveText(city);
    await expect(area.locator('option')).toHaveCount(43);
    await expect(chart.locator('circle.autkMark')).toHaveCount(96);
    const slow = chart.locator('[data-series="Slow"] circle.autkMark');
    await profiles.nth(0).press('Enter');
    await slow.nth(5).hover();
    await expect(page.locator('#hint')).toHaveText('Slow · 05:00 · 52 of 1,342 trips (3.9%)');
    await slow.nth(14).hover();
    await expect(page.locator('#hint')).toHaveText('Slow · 14:00 · 3,361 of 6,908 trips (48.7%)');
    await slow.nth(14).click();
    await expect(page.locator('#map-title')).toHaveText('Slow trips');

    const position = { x: 425, y: 465 };
    await canvas.hover({ position });
    await expect(tooltip).toHaveText('JFK · 0.1% 2 of 2,060 pickups');
    await canvas.click({ position });
    await expect(page.locator('#scope')).toHaveText('JFK');
    await expect(page.locator('#size')).toHaveText('2,060 trips');
    await expect(counts.nth(2)).toHaveText('1,991 · 96.7%');
    await profiles.nth(2).click();
    await expect(page.locator('#means')).toHaveText('Long & fast · 35.2 km/h · 20.4 min · 1.43×');
    await page.locator('#dropoff').click();
    await expect(area.locator('option')).toHaveCount(66);
    await expect(page.locator('#scope')).toHaveText('JFK');
    await expect(counts.nth(2)).toHaveText('758 · 96.9%');
    await canvas.hover({ position });
    await expect(tooltip).toHaveText('JFK · 96.9% 758 of 782 drop-offs');
    await canvas.click({ position });
    await expect(counts).toHaveText(city);
    await area.selectOption({ label: 'Midtown' });
    await expect(page.locator('#size')).toHaveText('21,968 trips');
    await page.locator('#pickup').click();
    await expect(page.locator('#size')).toHaveText('22,639 trips');
    await expect(profiles.nth(2)).toHaveAttribute('aria-pressed', 'true');
    await area.selectOption('');
    await expect(counts).toHaveText(city);
    await page.setViewportSize({ width: 320, height: 850 });
    await expect(chart.locator('.autk-series-legend')).toBeHidden();
    await expect.poll(() => chart.evaluate(el => {
        const panel = el.closest('.details-panel')!.getBoundingClientRect();
        return [...document.querySelectorAll('#parallel svg, #chart svg, #profiles button, #hint')]
            .every(child => child.getBoundingClientRect().right <= panel.right + 1);
    })).toBe(true);
});

test('COMPUTE10 compares fare estimates on the same rides across models and destinations', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute10.html');
    const models = page.locator('#models button');
    const errors = models.locator('b');
    const chart = page.locator('#chart circle.autkMark');
    const map = page.locator('#locations');
    const area = page.locator('#area');
    const hint = page.locator('#hint');
    // Independent double-precision least squares on the same TaxiVis split.
    const overall = ['$2.35', '$1.30', '$0.54'];
    await expect(errors).toHaveText(overall);
    await expect(page.locator('#baseline')).toContainText('($9.00) · $5.27');
    await expect(chart).toHaveCount(28793);
    await expect(area.locator('option')).toHaveCount(44);
    await expect(page.locator('#parity')).toBeVisible();
    const plot = page.locator('#chart');
    expect(Math.abs((await map.boundingBox())!.width - (await plot.boundingBox())!.width)).toBeLessThan(2);
    await expect(models.first().locator('i')).toHaveCSS('height', '6px');

    const airport = page.locator('.airport').filter({ hasText: 'JFK' });
    const box = (await map.boundingBox())!;
    const label = (await airport.boundingBox())!;
    const position = { x: label.x + label.width / 2 - box.x, y: label.y + label.height / 2 - box.y };
    await map.hover({ position });
    await expect(page.getByRole('tooltip')).toHaveText('JFK · 172 rides Mean bias −$15.57 · MAE $17.04');
    await map.click({ position });
    await expect(page.locator('#scope')).toHaveText('JFK');
    await expect(chart).toHaveCount(172);
    const jfk = ['$17.04', '$4.46', '$4.87'];
    await expect(errors).toHaveText(jfk);
    await expect(page.locator('#baseline')).toContainText('$40.15');
    for (const [model, bias] of [['Distance', '−$0.38'], ['Both', '−$1.86'], ['Duration', '−$15.57']]) {
        await models.filter({ hasText: model }).press('Enter');
        await expect(hint).toContainText(bias);
        await expect(page.locator('#map-title')).toContainText(model);
        await expect(errors).toHaveText(jfk);
        await expect(chart).toHaveCount(172);
    }
    await map.click({ position });
    await expect(errors).toHaveText(overall);
    await expect(area).toHaveValue('');
    await area.selectOption({ label: 'Midtown' });
    await expect(errors).toHaveText(['$2.04', '$1.22', '$0.44']);
    await expect(chart).toHaveCount(4707);
    await models.last().click();
    await area.selectOption('');
    await expect(models.last()).toHaveAttribute('aria-pressed', 'true');
    await expect(errors).toHaveText(overall);
    await expect(chart).toHaveCount(28793);
});

test('COMPUTE16 keeps the selected junction and reroutes across a simulated bridge closure', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute16.html');
    await expect(page.locator('[data-example-status]')).toHaveText('3,261 junctions', { timeout: 30000 });
    const route = page.locator('#route');
    const canvas = page.locator('.map-stage canvas').first();
    const bridge = page.locator('#bridge');
    const active = page.locator('#rows .active');
    await expect(page.locator('#origin')).toBeHidden();
    await expect(page.locator('#rows strong')).toHaveText(['472', '2,789']);
    // Outside the study area, ground, park and Salzach in the same fitted view.
    const colors = await mapPixels(canvas, [[30, 30], [162, 393], [567, 462], [219, 66]]);
    expect(colors).toEqual([
        [232, 239, 242, 255], [244, 244, 242, 255], [213, 234, 203, 255], [184, 222, 245, 255],
    ]);
    // OSM node 13051436943 in the default viewport.
    await canvas.click({ position: { x: 267, y: 255 } });
    await expect(active).toContainText('Salvator Apotheke');
    await expect(active).toContainText('815.3 m');
    await expect(page.locator('#note')).toContainText('+176.4 m');
    await expect(route).toHaveAttribute('fill', 'none');
    const path = await route.getAttribute('points');
    const origin = await page.locator('#origin').boundingBox();
    await bridge.selectOption('Closed');
    await expect(page.locator('#crossing')).toHaveClass('closed');
    await expect(active).toContainText('Riedenburg Apotheke');
    await expect(active).toContainText('991.7 m');
    await expect(route).not.toHaveAttribute('points', path!);
    expect(await page.locator('#origin').boundingBox()).toEqual(origin);
    await bridge.selectOption('Open');
    await expect(route).toHaveAttribute('points', path!);
    await page.locator('#clear').click();
    await expect(route).toHaveAttribute('points', '');
    await page.locator('#next').click();
    await expect(route).toHaveAttribute('points', path!);
    await page.locator('#next').click();
    await expect(route).not.toHaveAttribute('points', path!);
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(page.locator('#rows strong')).toHaveText(['819.8 m', '986.7 m']);
    await expect(page.locator('#origin')).toBeVisible();
    await page.locator('#clear').click();
    await bridge.selectOption('Closed');
    await expect(page.locator('#rows strong')).toHaveText(['511', '2,750']);
});

test('COMPUTE15 compares one pickup cell across bandwidths and keeps it pinned while navigating', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute15.html');
    await expect(page.locator('#peak')).toHaveText('0.1197', { timeout: 30000 });
    const canvas = page.locator('.map-stage canvas').first();
    const scope = page.locator('#scope');
    const values = page.locator('#comparison b');
    const marker = page.locator('#marker');
    const peaks = ['0.1197', '0.0627', '0.0453'];
    await expect(values).toHaveText(peaks);
    // Direct Gaussian sums over all 15,000 pickups at UTM 18N (585350, 4510550).
    const sample = ['0.0543', '0.0498', '0.0384'];
    const position = { x: 339, y: 267 };
    await canvas.hover({ position });
    await expect(scope).toHaveText('At cursor');
    await expect(values).toHaveText(sample);
    await canvas.hover({ position: { x: 10, y: 95 } });
    await expect(marker).toBeHidden();
    await expect(values).toHaveText(['—', '—', '—']);
    await canvas.click({ position });
    await expect(scope).toHaveText('Pinned cell');
    await expect(marker).toBeVisible();
    const initial = await marker.boundingBox();
    await page.selectOption('#bandwidth', '1000 m');
    await expect(page.locator('#comparison .active b')).toHaveText('0.0384');
    await expect(values).toHaveText(sample);
    await canvas.hover({ position });
    await page.mouse.down();
    await page.mouse.move(initial!.x + 60, initial!.y + 25, { steps: 4 });
    await page.mouse.up();
    await expect(scope).toHaveText('Pinned cell');
    await expect.poll(async () => (await marker.boundingBox())!.x).not.toBeCloseTo(initial!.x, 0);
    await page.locator('#reset').click();
    await expect.poll(async () => (await marker.boundingBox())!.x).toBeCloseTo(initial!.x, 0);
    await page.setViewportSize({ width: 320, height: 900 });
    await expect(values).toHaveText(sample);
    await page.locator('#clear').click();
    await expect(marker).toBeHidden();
    await expect(values).toHaveText(peaks);
});

test('COMPUTE14 links pickup cells and dots and keeps isolated cells in the test', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute14.html');
    await expect(page.locator('[data-example-status]')).toHaveText('175 cells', { timeout: 30000 });
    const map = page.locator('.map-stage canvas').first();
    const dots = page.locator('#chart circle.autkMark');
    const outline = page.locator('#outlines polygon');
    const ring = page.locator('#chart [data-annotation-id="selected"] circle');
    const links = page.locator('#links');
    const cell = page.locator('#cell');
    const mean = page.locator('#nearby');
    await expect(dots).toHaveCount(173);
    // Cell 1206 at the center of the Midtown grid in the default viewport.
    const midtown = { position: { x: 237, y: 289 } };
    await map.hover(midtown);
    await expect(cell).toHaveText('Cell 1206');
    await expect(page.locator('#trips')).toHaveText('499');
    await expect(page.locator('#mean')).toHaveText('$10.41');
    await expect(mean).toHaveText('$9.61');
    await expect(outline).toHaveCount(0);
    await map.click(midtown);
    await expect(outline).toHaveCount(4);
    await expect(ring).toHaveCount(1);
    await links.selectOption('Edges and corners');
    await expect(outline).toHaveCount(8);
    await expect(mean).toHaveText('$9.18');
    await expect(dots).toHaveCount(174);
    await page.selectOption('#measure', 'Duration');
    await expect(page.locator('#mean')).toHaveText('12.89 min');
    await expect(mean).toHaveText('10.73 min');
    await expect(cell).toHaveText('Cell 1206');
    await links.selectOption('Edges only');
    await expect(mean).toHaveText('11.48 min');
    await page.selectOption('#measure', 'Fare');
    await expect(mean).toHaveText('$9.61');

    // Cell 2513 has two diagonal neighbors but no edge neighbors.
    await map.click({ position: { x: 340, y: 88 } });
    await expect(cell).toHaveText('Cell 2513');
    await expect(mean).toHaveText('—');
    await expect(page.locator('#hint')).toContainText('Isolated');
    await expect(ring).toHaveCount(0);
    await links.selectOption('Edges and corners');
    await expect(outline).toHaveCount(2);
    await expect(mean).toHaveText('$11.54');
    await expect(ring).toHaveCount(1);
    await page.locator('#clear').click();
    await expect(outline).toHaveCount(0);
    await expect(ring).toHaveCount(0);

    const highest = dots.filter({ hasText: '17.0526' });
    await highest.hover();
    await expect(cell).toHaveText('Cell 101');
    await highest.click();
    await page.mouse.move(0, 0);
    await expect(outline).toHaveCount(4);
    await expect(page.locator('#trips')).toHaveText('38');
    await expect(mean).toHaveText('$15.11');
    await page.setViewportSize({ width: 320, height: 900 });
    await expect.poll(() => page.locator('#app .panel-header, #chart, #inspection, .data-note').evaluateAll(nodes =>
        nodes.every(n => n.scrollWidth <= n.clientWidth + 1 && n.scrollHeight <= n.clientHeight + 1))).toBe(true);
    await expect(cell).toHaveText('Cell 101');
    await expect(ring).toHaveCount(1);
    await page.locator('#clear').click();
    await expect(mean).toHaveText('—');
});

test('COMPUTE13 maps hourly cosine scores by ZIP and compares both rankings', async ({ page, request }) => {
    const csv = csvParse(await (await request.get('/data/parking.csv')).text());
    const counts = new Map<string, number[]>();
    for (const row of csv) {
        const zip = row['Incident Zip'];
        if (row['Complaint Type'] !== 'Illegal Parking' || !/^\d{5}$/.test(zip)) continue;
        const hour = new Date(row['Created Date']).getHours();
        const bins = counts.get(zip) ?? Array(24).fill(0);
        bins[hour]++;
        counts.set(zip, bins);
    }
    const eligible = [...counts].filter(([, bins]) => bins.reduce((a, b) => a + b) >= 50);
    expect(await (await request.get('/data/parking-hours.json')).json()).toEqual(Object.fromEntries(eligible));
    const areas = await (await request.get('/data/nyc-zctas.geojson')).json() as FeatureCollection;
    const codes = new Set(areas.features.map(f => f.properties!.zip));
    expect(codes.size).toBe(areas.features.length);
    expect(eligible.every(([zip]) => codes.has(zip))).toBe(true);
    // Changing the polygon order must not change the reference or either ranking.
    await page.route('**/nyc-zctas.geojson', route => route.fulfill({ json: { ...areas, features: areas.features.reverse() } }));
    await page.goto('/gallery/src/autk-compute/compute13.html');
    const zip = page.locator('#zip');
    const score = page.locator('#score');
    const buttons = page.locator('#ranking button');
    const verify = async (key: string) => {
        const a = counts.get(key)!;
        const results = eligible.filter(([code]) => code !== key).map(([code, b]) => ({
            code, value: a.reduce((s, n, i) => s + n * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b)),
        })).sort((x, y) => y.value - x.value);
        const ends = [...results.slice(0, 4), ...results.slice(-4).reverse()];
        await expect(zip).toHaveValue(key);
        await expect(buttons).toHaveText(ends.map(r => r.code + ' ' + r.value.toFixed(3)));
        await expect(score).toHaveText(results[0].value.toFixed(3));
        await expect(page.locator('#chart svg')).toHaveCount(1);
        await expect(page.locator('#chart circle.autkMark')).toHaveCount(48);
    };
    await verify('11205');
    await buttons.nth(4).click();
    await expect(score).toHaveText('0.288');
    await expect(page.locator('#counts')).toContainText('11225 · 76 reports');
    await expect(page.locator('#chart')).toContainText('11225');
    const marker = await page.locator('#comparison').boundingBox();
    const canvas = page.locator('.map-stage canvas').first();
    const box = await canvas.boundingBox();
    await canvas.click({ position: { x: marker!.x + marker!.width / 2 - box!.x, y: marker!.y + marker!.height / 2 - box!.y } });
    await verify('11225');
    await zip.fill('00000');
    await zip.press('Enter');
    expect(await zip.evaluate((el: HTMLInputElement) => el.validity.customError)).toBe(true);
    for (const key of ['10001', '11205']) {
        await zip.fill(key);
        await zip.press('Enter');
        await verify(key);
    }
    await page.setViewportSize({ width: 320, height: 880 });
    await expect.poll(() => page.locator('#app .panel-header, #chart, #ranking, .data-note').evaluateAll(nodes =>
        nodes.every(n => n.scrollWidth <= n.clientWidth + 1 && n.scrollHeight <= n.clientHeight + 1))).toBe(true);
    await expect(buttons.first()).toHaveAttribute('aria-pressed', 'true');
});

test('COMPUTE11 compares overlapping departures, including midnight, without double-counting rides', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute11.html');
    const charts = page.locator('#chart');
    const bars = charts.locator('rect.autkMark');
    const shared = page.locator('#parts strong');
    const status = page.locator('[data-example-status]');
    await expect(status).toHaveText('17,024 distinct trips');
    await expect(bars).toHaveCount(24);
    // Independent counts and means from the TLC extract for [06,09) and [07,10).
    await expect(shared).toHaveText(['310', '817', '417']);
    await expect(page.locator('#parts span')).toHaveText(['49.6 min', '58.0 min', '49.2 min']);
    await expect(page.locator('#first-info')).toHaveText('1,127 trips · 55.7 min');
    await expect(page.locator('#second-info')).toHaveText('1,234 trips · 55.0 min');
    await expect(charts.locator('[data-autk-units="817/1234"]')).toHaveCount(1);
    await bars.nth(12).click();
    await bars.nth(13).click();
    await expect(shared).toHaveText(['834', '2,678', '1,493']);
    await page.selectOption('#first', '23');
    await page.selectOption('#second', '0');
    await expect(shared).toHaveText(['645', '511', '21']);
    await expect(page.locator('#shared span')).toHaveText('35.6 min');
    await page.selectOption('#span', '1');
    await expect(shared).toHaveText(['645', '0', '401']);
    await expect(page.locator('#shared span')).toHaveText('—');
    await page.selectOption('#span', '3');
    await expect(shared).toHaveText(['645', '511', '21']);
    await page.setViewportSize({ width: 320, height: 850 });
    await expect.poll(() => charts.evaluate(el => {
        const ticks = [...el.querySelectorAll('.tick text')].filter(node => /^\d\d$/.test(node.textContent ?? '') &&
            node.getBoundingClientRect().top > el.getBoundingClientRect().bottom - 48);
        return ticks.length === 8 && ticks.every((node, i) => !i ||
            ticks[i - 1].getBoundingClientRect().right < node.getBoundingClientRect().left);
    })).toBe(true);
    await expect(charts.locator('[data-autk-units="511/532"]')).toHaveCount(1);
});

test('COMPUTE11 filters trips from the map and keeps sparse windows out of the ranking', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute11.html');
    const status = page.locator('[data-example-status]');
    await expect(status).toHaveText('17,024 distinct trips');
    const map = page.locator('#taxi-map');
    async function pick(name: string) {
        const box = (await map.boundingBox())!;
        const label = (await page.locator('.place').filter({ hasText: name }).boundingBox())!;
        await map.click({ position: { x: label.x + label.width / 2 - box.x, y: label.y + label.height / 2 - box.y } });
    }
    await pick('LGA');
    await expect(status).toHaveText('16,877 distinct trips');
    await page.selectOption('#days', 'Weekends');
    await expect(status).toHaveText('2,906 distinct trips');
    await expect(page.locator('#shortest span')).toHaveText('23:00–02:00 · 171 trips');
    await page.selectOption('#first', '4');
    await expect(page.locator('#first-info')).toHaveText('1 trip · 17.2 min');
    await page.locator('#zoom').click();
    await pick('Center');
    await expect(status).toHaveText('468 distinct trips');
    await expect(page.locator('#destination')).toHaveValue('161');
    await pick('Center');
    await expect(status).toHaveText('2,906 distinct trips');
    await page.selectOption('#span', '1');
    await expect(page.locator('#chart rect.autkMark')).toHaveCount(22);
    await page.selectOption('#first', '5');
    await expect(page.locator('#first-info')).toHaveText('No trips');
    await pick('Penn');
    await expect(status).toHaveText('202 distinct trips');
    await expect(page.locator('#ranking .rank span')).toHaveText(['No qualifying window', 'No qualifying window']);
    await page.selectOption('#destination', '');
    await page.selectOption('#days', 'All days');
    await page.selectOption('#span', '3');
    await page.locator('#zoom').click();
    await pick('JFK');
    await expect(status).toHaveText('17,024 distinct trips');
    await expect(page.locator('#longest strong')).toHaveText('55.7 min');
});

test('COMPUTE17 links probability ranges to pickup neighborhoods without refitting', async ({ page }) => {
    await page.goto('/gallery/src/autk-compute/compute17.html');
    const canvas = page.locator('canvas').first();
    const status = page.locator('[data-example-status]');
    const details = page.locator('#inspection b');
    const area = page.locator('#area');
    const bubbles = page.locator('#chart circle.autkMark');
    const score = page.locator('#score');
    await expect(status).toHaveText('3,000 pickups');
    await expect(score).toHaveText('0.12567');
    await expect(page.locator('#baseline')).toHaveText('0.18553');
    await expect(details).toHaveText(['3,000', '24.0%', '24.6%']);
    await expect(bubbles).toHaveCount(10);
    const bin = bubbles.filter({ hasText: 'Rides: 72' });
    await bin.click();
    await expect(status).toHaveText('72 pickups');
    await expect(page.locator('#range option:checked')).toHaveText('70–80%');
    await expect(details).toHaveText(['72', '75.3%', '70.8%']);
    await bin.click();
    await page.mouse.move(0, 0);
    await expect(status).toHaveText('3,000 pickups');

    const position = { x: 249, y: 310 };
    await canvas.click({ position });
    await page.mouse.move(0, 0);
    await expect(area.locator('option:checked')).toHaveText('Midtown-Times Square');
    await expect(details).toHaveText(['471', '20.8%', '25.9%']);
    await expect(page.locator('#city')).toHaveAttribute('points', /\d+,|\d+\./);
    await page.locator('#range').selectOption({ label: '70–80%' });
    await expect(status).toHaveText('10 pickups');
    await expect(details).toHaveText(['10', '74.9%', '80.0%']);
    // A short ride is orange and a long one is blue in this same forecast range.
    const [short, long] = await mapPixels(canvas, [[317, 160], [241, 141]]);
    expect(short[0]).toBeGreaterThan(short[2] + 80);
    expect(long[2]).toBeGreaterThan(long[0] + 30);
    await expect(score).toHaveText('0.12567');
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(status).toHaveText('10 pickups');
    await page.locator('#model').selectOption('Ridge');
    await expect(score).toHaveText('0.12597');
    await expect(status).toHaveText('471 pickups');
    await page.locator('#predictors').selectOption('Distance and peak hours');
    await expect(score).toHaveText('0.12521');
    await page.locator('#model').selectOption('Logistic');
    await expect(score).toHaveText('0.12460');
    await page.locator('#predictors').selectOption('Distance');
    await expect(score).toHaveText('0.12567');
    await area.selectOption('');
    await expect(page.locator('#city')).toHaveAttribute('points', '');
    await expect(status).toHaveText('3,000 pickups');
    await expect(details).toHaveText(['3,000', '24.0%', '24.6%']);
});
