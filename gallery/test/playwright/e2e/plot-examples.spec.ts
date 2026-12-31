import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import type { Locator } from '@playwright/test';
import ts from 'typescript';
import { expect, test } from '../test';

const marks = {
    PLOT02: { 'circle.autkMark': 38 },
    PLOT03: { 'rect.autkMark': 10 },
    PLOT04: { 'rect.autkMark': 24 },
    PLOT05: { 'tbody tr.autkMark': 38 },
    PLOT06: { 'path.autkMark': 38 },
    PLOT07: { 'circle.autkMark': 31 },
    PLOT08: { 'rect.autkMark': 13 },
    PLOT09: { 'circle.autkMark': 38, 'rect.autkMark': 9 },
    PLOT10: { '[data-series="Weekdays"] circle.autkMark': 24, '[data-series="Weekends"] circle.autkMark': 24 },
    PLOT11: { 'rect.autkMark': 16 },
    PLOT12: { 'circle.autkMark': 2274 },
};

test('PLOT03 keeps area intervals visible and shows the hovered neighborhood count', async ({ page }) => {
    await page.goto('/gallery/src/autk-plot/plot03.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.locator('.map-panel h2')).toHaveText('Manhattan neighborhoods');
    await expect(page.locator('#plot-title')).toHaveText('Neighborhood area distribution');
    const chart = page.locator('#plotBody svg');
    await expect(chart.locator('.axis-label')).toHaveText(['Area (km²)', 'Number of neighborhoods']);
    const ticks = chart.locator('.x.axis .tick text');
    await expect(ticks).toHaveCount(10);
    const note = page.locator('#plot .data-note');
    for (const width of [1200, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await chart.scrollIntoViewIfNeeded();
        await expect.poll(() => chart.evaluate(svg => {
            const bounds = svg.getBoundingClientRect();
            const title = svg.querySelector('.x.axis .axis-label')!.getBoundingClientRect();
            return [...svg.querySelectorAll('.x.axis .tick text')].every(tick => {
                const box = tick.getBoundingClientRect();
                return box.left >= bounds.left && box.right <= bounds.right && box.bottom < title.top;
            });
        })).toBe(true);
        const peak = chart.locator('rect.autkMark').filter({ hasText: '1.14–1.48' });
        const box = (await peak.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(note).toHaveText('1.14–1.48 km² · 12 neighborhoods');
        await page.mouse.move(0, 0);
        await expect(note).toHaveText('Hover for details · Brush to select');
    }
});

test('PLOT04 matches cell colors to neighborhood counts and shows both metric ranges', async ({ page }) => {
    await page.goto('/gallery/src/autk-plot/plot04.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.locator('.map-panel h2')).toHaveText('Manhattan neighborhoods');
    await expect(page.locator('#plot-title')).toHaveText('Area and perimeter');
    const chart = page.locator('#plotBody svg');
    await expect(chart.locator('.axis-label')).toHaveText(['Area (km²)', 'Perimeter (km)']);
    const cells = chart.locator('rect.autkMark');
    const scale = page.locator('#matrix-scale span');
    await expect(cells).toHaveCount(24);
    await expect(scale).toHaveText(['1', '2', '3', '4', '5']);
    const colors = await scale.evaluateAll(entries => entries.map(entry => getComputedStyle(entry, '::before').backgroundColor));
    expect(new Set(colors).size).toBe(5);
    const values = await cells.evaluateAll(nodes => nodes.map(cell => ({
        count: Number(cell.textContent?.split(': ')[1]), fill: getComputedStyle(cell).fill,
    })));
    expect(values.reduce((sum, cell) => sum + cell.count, 0)).toBe(38);
    for (const { count, fill } of values) expect(fill).toBe(colors[count - 1]);

    const peak = cells.filter({ hasText: '1.14-1.48 · 4.31-5.65: 5' });
    const note = page.locator('#matrix-details span');
    await peak.hover();
    await expect(note).toHaveText(['5 neighborhoods', '1.14–1.48 km² · 4.31–5.65 km']);
    await peak.click();
    await page.mouse.move(0, 0);
    await expect(note).toHaveText(['', 'Hover for details · Click to select']);
    await expect(peak).not.toHaveCSS('fill', colors[4]);

    await page.setViewportSize({ width: 320, height: 900 });
    await chart.scrollIntoViewIfNeeded();
    await expect.poll(() => chart.evaluate(svg => {
        const bounds = svg.getBoundingClientRect();
        return bounds.right <= innerWidth && [...svg.querySelectorAll('.tick text, .axis-label')].every(text => {
            const box = text.getBoundingClientRect();
            return box.left >= bounds.left && box.right <= bounds.right && box.bottom <= bounds.bottom;
        });
    })).toBe(true);
    expect(await scale.evaluateAll(entries => new Set(entries.map(entry => entry.getBoundingClientRect().top)).size)).toBe(1);
    await cells.filter({ hasText: '0.101-0.447 · 1.64-2.98' }).hover();
    await expect(note).toHaveText(['1 neighborhood', '0.101–0.447 km² · 1.64–2.98 km']);
});

const parallelAxes = ['Area (km²)', 'Perimeter (km)', 'District (CDTA)'];

test('PLOT06 links metric measurements and district codes to the map and supports vertical brushing', async ({ page }) => {
    await page.goto('/gallery/src/autk-plot/plot06.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.locator('.map-panel h2')).toHaveText('Manhattan neighborhoods');
    await expect(page.locator('#plot-title')).toHaveText('Parallel coordinates');
    const chart = page.locator('#plotBody svg');
    await expect(chart.locator('.axis-label')).toHaveText(parallelAxes);
    const districts = chart.locator('.autk-pcoords-axis').last().locator('.tick text');
    await expect(districts).toHaveCount(13);
    await expect(districts.first()).toHaveText('MN01');
    await expect(districts.last()).toHaveText('MN64');

    const details = page.locator('#neighborhood-details span');
    await page.locator('canvas').first().hover({ position: { x: 217, y: 440 } });
    await expect(details).toHaveText(['Financial District-Battery Park City', '1.79 km² · 13.81 km · MN01']);
    await chart.scrollIntoViewIfNeeded();
    const lines = chart.locator('path.autkMark');
    const point = await lines.filter({ hasText: 'MN64' }).evaluate((line: SVGPathElement) => {
        const { x, y } = line.getPointAtLength(line.getTotalLength() * 0.1).matrixTransform(line.getScreenCTM()!);
        return { x, y };
    });
    await page.mouse.move(point.x, point.y);
    await expect(details).toHaveText(['Central Park', '3.56 km² · 9.97 km · MN64']);

    const area = (await chart.locator('.autk-pcoords-axis .overlay').first().boundingBox())!;
    const x = area.x + area.width / 2;
    await page.mouse.move(x, area.y + 3);
    await page.mouse.down();
    await page.mouse.move(x, area.y + area.height / 2, { steps: 6 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(details).toHaveText(['', 'Hover for details · Brush to select']);
    await expect.poll(() => lines.evaluateAll(paths => new Set(paths.map(path => getComputedStyle(path).stroke)).size)).toBe(2);

    await page.setViewportSize({ width: 320, height: 900 });
    await chart.scrollIntoViewIfNeeded();
    await expect.poll(() => chart.evaluate(svg => {
        const bounds = svg.getBoundingClientRect();
        const labels = [...svg.querySelectorAll('.axis-label')].map(label => label.getBoundingClientRect());
        return labels.length === 3 && bounds.right <= innerWidth && labels.every((box, i) =>
            box.left >= (i ? labels[i - 1].right : bounds.left) && box.right <= bounds.right);
    })).toBe(true);
});

test.describe('PLOT07 in New York', () => {
    test.use({ timezoneId: 'America/New_York' });

    test('keeps March dates and counts matches to entire road segments across layer changes', async ({ page }) => {
        // Independent point-in-polygon and point-to-segment counts from the bundled files
        // in EPSG:3395 on a 1 cm grid. March 4 includes two matches on West Thames Street.
        const neighborhoods = [41, 38, 60, 52, 50, 83, 76, 74, 26, 53, 60, 77, 82, 49, 66, 45,
            101, 72, 83, 59, 53, 67, 39, 51, 70, 72, 69, 65, 60, 33, 67];
        const roads = [732, 686, 1212, 923, 960, 1340, 1230, 1329, 457, 880, 980, 1267, 1501, 832,
            1108, 773, 1704, 1230, 1380, 991, 796, 1045, 632, 830, 1124, 1313, 1099, 1140, 1014, 599, 1259];

        await page.goto('/gallery/src/autk-plot/plot07.html');
        const layer = page.getByLabel('Group noise reports by');
        async function checkDays(counts: number[]) {
            await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
            const titles = await page.locator('#plotBody circle.autkMark title').allTextContents();
            expect(titles.map(title => {
                const [date, value] = title.split(': ');
                return [date, value.endsWith('k') ? Math.round(parseFloat(value) * 1000) : Number(value)];
            })).toEqual(counts.map((count, i) => [`2025-03-${String(i + 1).padStart(2, '0')}`, count]));
        }
        await checkDays(neighborhoods);
        await layer.selectOption('roads');
        await checkDays(roads);
        const note = page.locator('#join-description');
        await expect(note).toContainText('200 projected meters');
        await page.setViewportSize({ width: 320, height: 900 });
        expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
        await layer.selectOption('neighborhoods');
        await checkDays(neighborhoods);
    });
});

test('PLOT08 fills the chart panel and links district area summaries to neighborhoods', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/gallery/src/autk-plot/plot08.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.getByText('Area by district', { exact: true })).toHaveCount(1);
    const chart = page.locator('#plotBody svg');
    await expect(chart.locator('.axis-label')).toHaveText(['District (CDTA)', 'Area (km²)']);
    const boxes = chart.locator('rect.autkMark');
    await expect(boxes).toHaveCount(13);
    const details = page.locator('#district-details');
    const district = boxes.filter({ hasText: 'MN06' });
    const park = boxes.filter({ hasText: 'MN64' });
    await park.hover();
    await expect(details).toHaveText('MN64 · 1 neighborhood · Median 3.56 km²');
    await district.hover();
    await expect(details).toHaveText('MN06 · 5 neighborhoods · Median 0.70 km²');
    await district.click();
    await page.mouse.move(0, 0);
    await expect(details).toHaveText('Hover for details · Click to select');

    for (const [width, height] of [[1200, 900], [1440, 1160], [320, 844]]) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => chart.evaluate(svg => {
            // The height observer replaces the SVG during a viewport change.
            if (!svg.isConnected || !svg.parentElement) return false;
            const bounds = svg.getBoundingClientRect();
            const host = svg.parentElement.getBoundingClientRect();
            const axis = svg.querySelector('.y.axis')!.getBoundingClientRect();
            return bounds.right <= innerWidth && Math.abs(bounds.height - host.height) < 1
                && axis.height > host.height * 0.75
                && [...svg.querySelectorAll('.tick text, .axis-label')].every(text => {
                    const box = text.getBoundingClientRect();
                    return box.left >= bounds.left && box.right <= bounds.right && box.bottom <= bounds.bottom;
                });
        })).toBe(true);
        if (width === 1440) await expect(chart.locator('circle.autkPartial')).toHaveCount(5);
    }
    await district.hover();
    await expect(details).toHaveText('MN06 · 5 neighborhoods · Median 0.70 km²');
    expect(await details.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    expect(errors).toEqual([]);
});

const linkedAxes = ['Area (km²)', 'Perimeter (km)', 'Area (km²)', 'Neighborhoods'];

test('PLOT09 highlights neighborhoods across plots and keeps complete area intervals visible', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto('/gallery/src/autk-plot/plot09.html');
    await expect(page.locator('#map-status')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await expect(page.getByText('Area and perimeter', { exact: true })).toHaveCount(1);
    await expect(page.locator('#plotBody .axis-label')).toHaveText(linkedAxes);
    const scatter = page.locator('#plotScatter');
    const histogram = page.locator('#plotHistogram');
    const points = scatter.locator('circle.autkMark');
    const bars = histogram.locator('rect.autkMark');
    await expect(points).toHaveCount(38);
    await expect(bars).toHaveCount(10);
    const distribution = await bars.locator('title').allTextContents();
    expect(distribution[3]).toBe('1.14–1.48: 12');
    const base = await points.first().evaluate(point => getComputedStyle(point).fill);
    const selected = () => points.evaluateAll((nodes, fill) =>
        nodes.filter(node => getComputedStyle(node).fill !== fill).length, base);
    const peak = bars.filter({ hasText: '1.14–1.48' });
    await peak.click();
    await page.mouse.move(0, 0);
    await expect.poll(selected).toBe(12);
    await peak.click();
    await page.mouse.move(0, 0);
    await expect.poll(selected).toBe(0);

    const box = (await scatter.locator('.overlay').boundingBox())!;
    await page.mouse.move(box.x + 1, box.y + 0.4 * box.height);
    await page.mouse.down();
    await page.mouse.move(box.x + 0.48 * box.width, box.y + 0.9 * box.height, { steps: 8 });
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(histogram.locator('rect.autkPartial').first()).toBeAttached();
    const count = await selected();
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(38);
    await expect(points).toHaveCount(38);
    await expect(bars.locator('title')).toHaveText(distribution);

    for (const width of [1200, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.locator('#plotBody svg').evaluateAll(charts => charts.length === 2 && charts.every(svg => {
            const bounds = svg.getBoundingClientRect();
            const axis = svg.querySelector('.y.axis path')!.getBoundingClientRect();
            const title = svg.querySelector('.x.axis .axis-label')!.getBoundingClientRect();
            return axis.height >= 180 && bounds.right <= innerWidth && title.bottom <= bounds.bottom
                && [...svg.querySelectorAll('.x.axis .tick text')].every(tick => {
                    const rect = tick.getBoundingClientRect();
                    return rect.left >= bounds.left && rect.right <= bounds.right && rect.bottom < title.top;
                });
        }))).toBe(true);
        await expect(histogram.locator('.x.axis .tick text')).toHaveText(distribution.map(bin => bin.split(':')[0]));
        await expect.poll(selected).toBe(count);
    }
});

test('PLOT10 shows local hourly rates and links the same reports in both directions', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto('/gallery/src/autk-plot/plot10.html');
    await expect(page.locator('[data-example-status]')).toHaveText('21 weekdays · 10 weekend days');
    const timeline = page.locator('#noiseTimeline');
    const locations = page.locator('#noiseLocations');
    const weekends = timeline.locator('[data-series="Weekends"] circle.autkMark');
    const details = page.locator('#hour-details');
    await expect(page.locator('.panel-header h2')).toHaveText(['Reports by hour', 'Reports by location']);
    await expect(page.locator('#app')).not.toContainText('Autk Plot');
    const panels = page.locator('#app .details-panel');
    expect((await panels.first().boundingBox())!.width).toEqual((await panels.last().boundingBox())!.width);

    // The March CSV has 2,538 reports over 31 days, including 87 at 08:00 on weekend days.
    const mean = 2538 / (31 * 24);
    await expect(timeline.locator('text[data-annotation-id="mean"]')).toHaveText(`Mean ${mean.toFixed(2)}`);
    const y = (hour: number) => weekends.nth(hour).evaluate(el => Number(el.getAttribute('cy')));
    const baseline = await y(4);
    const peak = await y(8);
    const line = Number(await timeline.locator('[data-annotation-id="mean"] line').getAttribute('y1'));
    expect(0.3 + (baseline - line) * (8.7 - 0.3) / (baseline - peak)).toBeCloseTo(mean, 6);
    await expect(weekends.nth(4).locator('title')).toHaveText('Weekends · 04: 0.3');
    await expect(weekends.nth(6).locator('title')).toHaveText('Weekends · 06: 0.9');
    await timeline.scrollIntoViewIfNeeded();
    const point = (await weekends.nth(8).boundingBox())!;
    await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2);
    await expect(details).toHaveText('Weekends · 08:00 · 8.7 reports/day');
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(0, 0);
    await expect(details).toHaveText('Click a point or drag to select hours');
    const cells = locations.locator('.autkPartial');
    await expect(cells.first()).toBeAttached();
    const clear = () => locations.locator('.autkClear').click({ position: { x: 16, y: 16 } });
    await clear();
    await expect(cells).toHaveCount(0);
    const brush = (await timeline.locator('.overlay').boundingBox())!;
    await page.mouse.move(brush.x + brush.width * 0.3, brush.y + 80);
    await page.mouse.down();
    await page.mouse.move(brush.x + brush.width * 0.4, brush.y + 80, { steps: 6 });
    await page.mouse.up();
    await expect(cells.first()).toBeAttached();
    await clear();
    await locations.locator('.autkMark').first().click();
    await expect(timeline.locator('.autkPartialSeries').first()).toBeAttached();
    await clear();
    await expect(timeline.locator('.autkPartialSeries')).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 900 });
    await expect.poll(() => page.locator('#app .panel-header, #app .plot-body, #app .data-note').evaluateAll(elements =>
        elements.every(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight
            && el.getBoundingClientRect().right <= innerWidth))).toBe(true);
});

test('PLOT05 keeps selection and sorting instructions visible when panels stack or share a row', async ({ page }) => {
    await page.goto('/gallery/src/autk-plot/plot05.html');
    const note = page.locator('#plot .data-note');
    await expect(note).toHaveText('Select a row · Click a header to sort');
    await expect(page.locator('#plotBody tbody tr')).toHaveCount(38);
    for (const width of [1200, 901, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await note.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    }
});

async function checkNeighborhoodTable(table: Locator): Promise<void> {
    const columns = table.locator('th');
    const rows = table.locator('tbody tr');
    await expect(columns).toHaveText(['Neighborhood', 'Area (km²)', 'Perimeter (km)']);
    await expect(rows).toHaveCount(38);
    await expect(rows.filter({ hasText: 'Financial District-Battery Park City' }).locator('td'))
        .toHaveText(['Financial District-Battery Park City', '1.79', '13.81']);
    await table.getByRole('columnheader', { name: 'Area (km²)' }).click();
    await expect(rows.first().locator('td')).toHaveText(['United Nations', '0.10', '1.64']);
    const perimeter = table.getByRole('columnheader', { name: 'Perimeter (km)' });
    await perimeter.click();
    await perimeter.click();
    await expect(rows.first().locator('td').last()).toHaveText('14.99');
}

test('PLOT11 resolves clicks and hover against the current drop-off zone', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 960 });
    await page.goto('/gallery/src/autk-plot/plot11.html');
    const zone = page.locator('#taxi-destination');
    const timeline = page.locator('#taxi-timeline');
    const details = page.locator('#taxi-point-status');
    const status = page.locator('#taxi-hours-status');
    await expect(zone).toHaveText('Midtown Center');
    await expect(page.locator('#app select')).toHaveCount(0);
    await expect(page.locator('.panel-header h2')).toHaveText(['Drop-off zone', 'Median trip time', 'Trip duration by airport']);
    await expect(page.locator('#app')).not.toContainText('Autk Plot');
    await expect(status).toHaveText('All hours · 2,426 JFK · 3,258 LaGuardia');

    // Independent CSV counts for pickups at JFK at 10 a.m. Some routes have missing hours.
    const selectJFK = async (median: string, count: number) => {
        const title = `JFK · 10:00 · ${median} min`;
        const point = timeline.locator('[data-series="JFK"] circle.autkMark').filter({ hasText: title });
        await expect(point).toHaveCount(1);
        await timeline.scrollIntoViewIfNeeded();
        const box = (await point.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await expect(details).toHaveText(`${title} · ${count} trips`);
        await page.mouse.down();
        await page.mouse.up();
        await expect(status).toHaveText(`10:00 · ${count} JFK · 0 LaGuardia`);
        await expect(page.locator('#taxi-distribution rect.autkMark')).toHaveCount(8);
    };
    await selectJFK('43.0', 71);
    // Midtown East in the initial fixed map frame.
    await page.locator('#taxi-map').click({ position: { x: 121, y: 360 } });
    await expect(zone).toHaveText('Midtown East');
    await expect(status).toHaveText('All hours · 2,052 JFK · 2,569 LaGuardia');
    await selectJFK('41.9', 57);
    await page.getByRole('button', { name: 'Previous drop-off zone' }).press('Enter');
    await expect(zone).toHaveText('Midtown Center');
    await selectJFK('43.0', 71);

    const brush = (await timeline.locator('.overlay').boundingBox())!;
    await page.mouse.move(brush.x + brush.width * 0.28, brush.y + 40);
    await page.mouse.down();
    await page.mouse.move(brush.x + brush.width * 0.4, brush.y + 40, { steps: 8 });
    await page.mouse.up();
    await expect(status).toHaveText('07:00–09:00 · 187 JFK · 502 LaGuardia');
    await page.getByRole('button', { name: 'Next drop-off zone' }).click();
    await expect(status).toHaveText('All hours · 2,052 JFK · 2,569 LaGuardia');
    await expect(timeline.locator('.autkBrush .selection[width]')).toHaveCount(0);
    await expect(page.locator('#taxi-distribution rect.autkMark')).toHaveCount(16);
    await page.setViewportSize({ width: 320, height: 900 });
    await page.getByRole('button', { name: 'Previous drop-off zone' }).click({ clickCount: 2 });
    await expect(zone).toHaveText('Times Sq/Theatre District');
    for (const bar of await page.locator('.panel-header, .panel-footer, .data-note').all()) {
        expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
    }
});

test('PLOT12 starts a new selection across views and switches routes by map or keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 960 });
    await page.goto('/gallery/src/autk-plot/plot12.html');
    const status = page.locator('#taxi-sample-status');
    const weekday = page.locator('#taxi-weekday');
    const hourly = page.locator('#taxi-hourly');
    const noon = hourly.locator('rect.autkMark').filter({ hasText: '12:00' });
    await expect(status).toHaveText('800 sampled trips');
    await expect(page.locator('#app select')).toHaveCount(0);
    await expect(page.locator('#app')).not.toContainText('Autk Plot');
    await expect(page.locator('#taxi-route-status')).toHaveText('2,274 trips on this route');
    await expect(page.locator('.taxi-cohorts circle.autkMark')).toHaveCount(800);
    await expect(page.locator('.taxi-cohorts .y.axis').last()).toHaveText(
        (await weekday.locator('.y.axis').textContent())!);
    const panels = page.locator('#app > .map-panel, #app > .taxi-analysis');
    expect((await panels.first().boundingBox())!.height).toEqual((await panels.last().boundingBox())!.height);

    // Among the first 400 trips from each group in the CSV, the $38 trip is one of
    // 28 at 10 a.m. No part of that hour should carry into the 63 trips at noon.
    const trip = weekday.locator('circle.autkMark').filter({ hasText: '41.7' }).filter({ hasText: '$38' });
    await expect(trip).toHaveCount(1);
    await expect(hourly.locator('rect.autkMark title').filter({ hasText: '10:00: 28' })).toHaveCount(1);
    await weekday.scrollIntoViewIfNeeded();
    const point = (await trip.boundingBox())!;
    await page.mouse.click(point.x + point.width / 2, point.y + point.height / 2);
    await expect(status).toHaveText('1 of 800 selected');
    await expect(hourly.locator('.autkPartial')).toHaveAttribute('data-autk-units', '1/28');
    await noon.click();
    await expect(status).toHaveText('63 of 800 selected');
    await noon.click();
    await expect(status).toHaveText('800 sampled trips');

    await weekday.scrollIntoViewIfNeeded();
    const brush = (await weekday.locator('.overlay').boundingBox())!;
    await page.mouse.move(brush.x + brush.width * 0.2, brush.y + brush.height * 0.32);
    await page.mouse.down();
    await page.mouse.move(brush.x + brush.width * 0.7, brush.y + brush.height * 0.8, { steps: 8 });
    await page.mouse.up();
    await expect(hourly.locator('.autkPartial').first()).toBeAttached();
    await noon.click();
    await expect(status).toHaveText('63 of 800 selected');
    await expect(weekday.locator('.selection[width]')).toHaveCount(0);

    // Financial District North and Midtown North in the initial Manhattan frame.
    const map = page.locator('#taxi-map');
    await map.click({ position: { x: 122, y: 552 } });
    await expect(page.locator('#taxi-pickup')).toHaveText('Financial District North');
    await page.locator('[data-stop="destination"] .route-target').click();
    await map.click({ position: { x: 255, y: 214 } });
    await expect(page.locator('#taxi-destination')).toHaveText('Midtown North');
    await expect(status).toHaveText('106 sampled trips');
    await expect(weekday.locator('circle.autkMark')).toHaveCount(88);
    await expect(page.locator('#taxi-weekend circle.autkMark')).toHaveCount(18);
    await noon.click();
    await expect(status).toHaveText('1 of 106 selected');
    await page.getByRole('button', { name: 'Next pickup zone' }).press('Enter');
    await expect(page.locator('#taxi-pickup')).toHaveText('JFK Airport');
    await expect(status).toHaveText('800 sampled trips');
    await page.getByRole('button', { name: 'Previous drop-off zone' }).click();
    await expect(page.locator('#taxi-destination')).toHaveText('Midtown East');
    for (const width of [901, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.locator('#app .panel-header, #app .panel-footer, #app .data-note, .route-target')
            .evaluateAll(elements => elements.every(el => el.scrollHeight <= el.clientHeight + 1
                && el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth))).toBe(true);
    }
});

test('Plot excerpts run as standalone TypeScript without Gallery hosts or controls', async ({ page }, info) => {
    const files: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    for (const [id, expected] of Object.entries(marks)) {
        await test.step(id, async () => {
            await page.goto('/gallery/src/autk-plot/' + id.toLowerCase() + '.html');
            await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
            if (id === 'PLOT02') {
                await expect(page.locator('.map-panel h2')).toHaveText('Manhattan neighborhoods');
                await expect(page.locator('#plot-title')).toHaveText('Area and perimeter');
                await expect(page.locator('#plotBody .axis-label')).toHaveText(['Area (km²)', 'Perimeter (km)']);
                const details = page.locator('#neighborhood-details span');
                await page.locator('canvas').first().hover({ position: { x: 217, y: 440 } });
                await expect(details).toHaveText(['Financial District-Battery Park City', '1.79 km² · 13.81 km']);
                const overlay = page.locator('#plotBody .overlay');
                await overlay.hover({ position: { x: 1, y: (await overlay.boundingBox())!.height - 1 } });
                await expect(details).toHaveText(['United Nations', '0.10 km² · 1.64 km']);
            }
            if (id === 'PLOT05') await checkNeighborhoodTable(page.locator('#plotBody table'));
            const focus = await page.locator('.task-code').innerText();
            expect(focus.split('\n').length).toBeLessThanOrEqual(4);
            expect(focus).not.toContain('document.');
            await page.locator('details.example-source summary').click();
            const code = page.locator('details.example-source code');
            await expect(code).toContainText(focus);
            const program = await code.innerText();
            expect(program).not.toMatch(/querySelector|getElementById|runExample|exampleVariant/);

            const host = info.outputPath(id + '.html');
            const script = info.outputPath(id + '.ts');
            files.push(script);
            await writeFile(host, `<body><script type="module" src="./${id}.ts"></script></body>`);
            await writeFile(script, program);
            await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
            for (const [selector, count] of Object.entries(expected)) {
                await expect(page.locator(selector)).toHaveCount(count);
            }
            expect(errors).toEqual([]);
            if (id === 'PLOT05') await checkNeighborhoodTable(page.locator('table'));
            if (id === 'PLOT08') {
                await expect(page.locator('.axis-label')).toHaveText(['District (CDTA)', 'Area (km²)']);
                await expect(page.locator('rect.autkMark title').filter({ hasText: 'MN64' }))
                    .toContainText('n = 1 median = 3.55935');
            }
            if (id === 'PLOT06') {
                await expect(page.locator('.axis-label')).toHaveText(parallelAxes);
                await expect(page.locator('[autkBrushId="areaKm2"] .selection')).toBeVisible();
                const colors = await page.locator('path.autkMark').evaluateAll(paths =>
                    paths.map(path => getComputedStyle(path).stroke));
                // 23 of the 38 source areas are between 1 and 2 km².
                const counts = [...new Set(colors)].map(color => colors.filter(c => c === color).length);
                expect(counts.sort()).toEqual([15, 23]);
                await expect(page.locator('path.autkMark title').filter({ hasText: 'MN64' }))
                    .toHaveText('Area (km²): 3.55935 Perimeter (km): 9.97341 District (CDTA): MN64');
            }
            if (id === 'PLOT02') {
                await expect(page.locator('.axis-label')).toHaveText(['Area (km²)', 'Perimeter (km)']);
                // Central Park, independently measured in the source State Plane projection.
                await expect(page.locator('circle.autkMark title').filter({ hasText: 'Area (km²): 3.55935' }))
                    .toContainText('Perimeter (km): 9.97341');
            }
            if (id === 'PLOT03') {
                await expect(page.locator('.axis-label')).toHaveText(['Area (km²)', 'Number of neighborhoods']);
                // Ten equal-width area bins for the 38 Manhattan neighborhoods, including one empty interval.
                const titles = await page.locator('rect.autkMark title').allTextContents();
                expect(titles.map(title => Number(title.split(': ')[1]))).toEqual([1, 3, 5, 12, 6, 3, 6, 1, 0, 1]);
                expect(titles[3]).toBe('1.14–1.48: 12');
                // MN06 fills the smallest bin and contributes two neighborhoods to each of two other bins.
                const fractions = await page.locator('rect.autkPartial').evaluateAll(bars =>
                    bars.map(bar => bar.getAttribute('data-autk-units')));
                expect(fractions.sort()).toEqual(['1/1', '2/12', '2/3']);
            }
            if (id === 'PLOT04') {
                await expect(page.locator('.axis-label')).toHaveText(['Area (km²)', 'Perimeter (km)']);
                const cell = page.locator('rect.autkMark').filter({ hasText: '1.14-1.48 · 4.31-5.65: 5' });
                const logged = page.waitForEvent('console', msg => msg.text().startsWith('Provenance'));
                await cell.click();
                const path = await (await logged).args()[1].jsonValue() as { stage: string; ids: string[] }[];
                expect(path[0].stage).toBe('D0');
                expect(path[0].ids).toHaveLength(5);
                expect(path.at(-1)?.stage).toBe('M');
                expect(path.at(-1)?.ids).toHaveLength(1);
            }
            if (id === 'PLOT03' || id === 'PLOT09') {
                const histogram = page.locator('svg').last();
                expect(await histogram.evaluate(svg => {
                    const bottom = svg.getBoundingClientRect().bottom;
                    return [...svg.querySelectorAll('.x.axis .tick text')].every(t => t.getBoundingClientRect().bottom <= bottom);
                })).toBe(true);
            }
            if (id === 'PLOT07') {
                await expect(page.locator('circle.autkMark title').last()).toHaveText('2025-03-31: 87');
            }
            if (id === 'PLOT09') {
                await expect(page.locator('.axis-label')).toHaveText(linkedAxes);
                await expect(page.locator('circle.autkMark title').filter({ hasText: 'Area (km²): 3.55935' }))
                    .toContainText('Perimeter (km): 9.97341');
                const overlay = page.locator('.overlay');
                const box = (await overlay.boundingBox())!;
                await page.mouse.move(box.x + 2, box.y + 2);
                await page.mouse.down();
                await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.7, { steps: 5 });
                await page.mouse.up();
                await expect(page.locator('rect.autkPartial').first()).toBeAttached();
            }
            if (id === 'PLOT10') {
                // The CSV has 87 reports at 8 a.m. across ten weekend days.
                const peak = page.locator('[data-series="Weekends"] circle.autkMark').nth(8);
                await expect(peak.locator('title')).toHaveText('Weekends · 8: 8.7');
                await expect(page.locator('[data-annotation-id="night"] rect')).toBeVisible();
                const callout = page.locator('[data-annotation-id="peak"] circle');
                for (const coord of ['cx', 'cy']) {
                    await expect(callout).toHaveAttribute(coord, (await peak.getAttribute(coord))!);
                }
            }
            if (id === 'PLOT11') {
                // Trips lasting 30 to 45 minutes, grouped by origin for Midtown Center and Midtown East.
                const shares = () => page.locator('rect.autkMark').evaluateAll(nodes => {
                    const heights = nodes.map(n => Number(n.getAttribute('height')));
                    return [0, 8].map(i => heights[i + 2] / heights.slice(i, i + 8).reduce((a, b) => a + b));
                });
                expect(await shares()).toEqual([expect.closeTo(1026 / 2426, 4), expect.closeTo(1262 / 3258, 4)]);
                await expect.poll(shares).toEqual([expect.closeTo(995 / 2052, 4), expect.closeTo(571 / 2569, 4)]);
                await expect(page.locator('svg')).toHaveCount(1);
            }
            if (id === 'PLOT12') {
                const axes = page.locator('svg .y.axis');
                await expect(axes).toHaveCount(2);
                for (const chart of await page.locator('svg').all()) {
                    await expect(chart.locator('[data-annotation-id="trend"] line')).toBeVisible();
                    await expect(chart.locator('[data-annotation-id="center"] circle')).toBeVisible();
                }
                expect(await axes.first().textContent()).toEqual(await axes.last().textContent());
            }
        });
    }
    const program = ts.createProgram(files, {
        strict: true, skipLibCheck: true, noEmit: true, target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    });
    const errorsByFile = ts.getPreEmitDiagnostics(program).map(d => ({
        file: d.file?.fileName, message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
    }));
    expect(errorsByFile).toEqual([]);
});
