import { ensureAutkIds } from '@urban-toolkit/autk-core';
import { csvParse } from 'd3-dsv';

// Anchor a regular grid at 74.02° W, 40.70° N. Use integer units of 0.00001°
// to keep pickups on a boundary in the same cell across implementations.
export function taxiCells(csv: string) {
    const cells = new Map<number, { trips: number; fare: number; minutes: number }>();
    for (const row of csvParse(csv)) {
        if (!(+row.fare_usd > 0)) continue;
        const x = Math.floor((Math.round(+row.pickup_lon * 100000) + 7402000) / 500);
        const y = Math.floor((Math.round(+row.pickup_lat * 100000) - 4070000) / 400);
        const id = 100 * y + x + 1;
        const cell = cells.get(id) ?? { trips: 0, fare: 0, minutes: 0 };
        cell.trips++;
        cell.fare += +row.fare_usd;
        cell.minutes += +row.duration_sec / 60;
        cells.set(id, cell);
    }
    const features = [...cells]
        .filter(([, cell]) => cell.trips >= 10)
        .sort(([a], [b]) => a - b)
        .map(([cell, { trips, fare, minutes }]) => {
            const x = (cell - 1) % 100, y = Math.floor((cell - 1) / 100);
            const west = (500 * x - 7402000) / 100000, east = (500 * (x + 1) - 7402000) / 100000;
            const south = (400 * y + 4070000) / 100000, north = (400 * (y + 1) + 4070000) / 100000;
            return {
                type: 'Feature' as const,
                geometry: { type: 'Polygon' as const, coordinates: [[
                    [west, south], [east, south], [east, north], [west, north], [west, south],
                ]] },
                properties: { cell, x, y, trips, fare: fare / trips, minutes: minutes / trips },
            };
        });
    return ensureAutkIds({ type: 'FeatureCollection', features });
}

export function adjacentCells(collection: ReturnType<typeof taxiCells>, diagonals: boolean) {
    const offsets = diagonals ? [-101, -100, -99, -1, 1, 99, 100, 101] : [-100, -1, 1, 100];
    const ids = new Map(collection.features.map(f => [f.properties.cell, f.autkId]));
    return new Map([...ids].map(([cell, id]) => [
        id, offsets.map(delta => ids.get(cell + delta)).filter(other => other !== undefined),
    ]));
}
