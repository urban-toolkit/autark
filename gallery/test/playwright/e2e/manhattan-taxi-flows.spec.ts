import { writeFile } from 'node:fs/promises';
import { relative, sep } from 'node:path';
import { csvParse } from 'd3-dsv';
import type { AutkDb } from '@urban-toolkit/autk-db';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { expect, test } from '../test';

type Point = [number, number];

test('A09 copied program queries hourly trips for drawn flows in either direction', async ({ page, request }, info) => {
    await page.goto('/gallery/src/autk-map/manhattan-taxi-flows.html');
    await expect(page.locator('[data-example-status]')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
    await page.locator('details.example-source summary').click();
    const code = page.locator('details.example-source code');
    await expect(code).toContainText('MapEvent.NAMED_SELECTION');
    const program = await code.innerText();
    expect(program).toContain(await page.locator('.task-code').innerText());

    // Run the published TypeScript with Vite and a bare canvas, away from the live demo.
    const host = info.outputPath('index.html');
    await writeFile(host, '<style>body{margin:0}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>');
    await writeFile(info.outputPath('example.ts'), program + '\nexport { map, db };');
    await page.goto('/' + relative(process.cwd(), host).split(sep).join('/'));
    const app = await page.evaluateHandle(async () => {
        const url = new URL('example.ts', location.href).href;
        const { map, db }: { map: AutkMap; db: AutkDb } = await import(url);
        const query = db.rawQuery.bind(db);
        let queries = 0;
        db.rawQuery = (params) => {
            queries++;
            return query(params);
        };
        return { map, queries: () => queries };
    });

    async function drag(from: Point, to: Point) {
        const [start, end] = await app.evaluate(({ map }, points) =>
            points.map(point => map.lonLatToScreen(...point)!), [from, to]);
        await page.mouse.move(...start);
        await page.mouse.down();
        await page.mouse.move(...end, { steps: 5 });
        await page.mouse.up();
    }

    await page.getByTitle('Draw rectangle region', { exact: false }).click();
    await drag([-73.994, 40.766], [-73.968, 40.746]);
    await drag([-74.015, 40.728], [-73.988, 40.703]);
    expect(await app.evaluate(a => a.queries())).toBe(0);

    // Use the actual rectangle bounds after screen-pixel rounding, independently of selectionSql.
    const rectangles = await app.evaluate(({ map }) => map.namedSelections.flatMap(s => s.places)
        .filter(p => p.kind === 'region').map(({ ring }) => {
            const xs = ring.map(p => p[0]);
            const ys = ring.map(p => p[1]);
            return { west: Math.min(...xs), east: Math.max(...xs), south: Math.min(...ys), north: Math.max(...ys) };
        }));
    expect(rectangles).toHaveLength(2);
    const [midtown, downtown] = rectangles;
    const trips = csvParse(await (await request.get('/data/manhattan-taxi-trips.csv')).text());
    function inside(box: typeof midtown, lon: number, lat: number) {
        return box.west <= lon && lon <= box.east && box.south <= lat && lat <= box.north;
    }
    function tally(from: typeof midtown, to: typeof midtown) {
        const counts = Array<number>(24).fill(0);
        for (const trip of trips) {
            if (inside(from, +trip.pickup_lon, +trip.pickup_lat) && inside(to, +trip.dropoff_lon, +trip.dropoff_lat)) {
                counts[+trip.hour]++;
            }
        }
        return counts;
    }

    async function checkFlow(from: Point, to: Point, expected: number[]) {
        const logged = page.waitForEvent('console', msg => msg.text().startsWith('Hourly flow counts:'));
        await drag(from, to);
        const rows = await (await logged).args()[1].jsonValue() as { hour: number; trips: number | bigint }[];
        const actual = Array<number>(24).fill(0);
        for (const row of rows) actual[Number(row.hour)] = Number(row.trips);
        expect(actual).toEqual(expected);
    }

    const a: Point = [-73.981, 40.756];
    const b: Point = [-74.001, 40.715];
    const forward = tally(midtown, downtown);
    const reverse = tally(downtown, midtown);
    expect(forward).not.toEqual(reverse);
    await page.getByTitle('Draw flow arrow', { exact: false }).click();
    await checkFlow(a, b, forward);
    const undo = page.getByTitle('Undo last selection edit');
    await undo.click();
    expect(await app.evaluate(a => a.queries())).toBe(1);
    await checkFlow(b, a, reverse);
    await checkFlow(a, b, forward.map((n, hour) => n + reverse[hour]));
});
