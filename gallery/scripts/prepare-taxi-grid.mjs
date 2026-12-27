// Run node gallery/scripts/prepare-taxi-grid.mjs from the repository root.
import { readFile, writeFile } from 'node:fs/promises';
import { taxiCells } from '../src/autk-compute/taxi-cells.ts';

// Use the same NYC Open Data sample and grid as the live lesson. IDs belong to the next session.
const grid = taxiCells(await readFile('gallery/public/data/manhattan-taxi-trips.csv', 'utf8'));
const json = JSON.stringify(grid, (key, value) => key === 'autkId' ? undefined : value);
await writeFile('gallery/public/data/taxi-grid.geojson', json + '\n');
