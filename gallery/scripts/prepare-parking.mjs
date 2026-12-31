// Download https://data.cityofnewyork.us/resource/35j5-n34v.geojson (NYC Open Data, December 2026).
// Run node gallery/scripts/prepare-parking.mjs <download.geojson> from the repository root.
import { readFile, writeFile } from 'node:fs/promises';
import { area, booleanPointInPolygon, centerOfMass, pointOnFeature, polygon, truncate } from '@turf/turf';
import { csvParse } from 'd3-dsv';

const directory = 'gallery/public/data/';
const rows = csvParse(await readFile(directory + 'parking.csv', 'utf8'));
const hours = new Map();
for (const row of rows) {
    const zip = row['Incident Zip'];
    const time = / (\d+):\d+:\d+ (AM|PM)$/.exec(row['Created Date']);
    if (row['Complaint Type'] !== 'Illegal Parking' || !/^\d{5}$/.test(zip) || !time) continue;
    if (!hours.has(zip)) hours.set(zip, Array(24).fill(0));
    hours.get(zip)[Number(time[1]) % 12 + (time[2] === 'PM' ? 12 : 0)]++;
}
const counts = Object.fromEntries([...hours].filter(([, bins]) => bins.reduce((a, b) => a + b) >= 50));

// Preserve shared boundaries. Place labels on the largest piece of each Census area.
const zones = truncate(JSON.parse(await readFile(process.argv[2], 'utf8')), { precision: 6 });
for (const feature of zones.features) {
    const zip = feature.properties.zcta5;
    const main = feature.geometry.coordinates.map(rings => polygon(rings)).sort((a, b) => area(b) - area(a))[0];
    const center = centerOfMass(main);
    const point = booleanPointInPolygon(center, main) ? center : pointOnFeature(main);
    feature.properties = { zip, center: point.geometry.coordinates.map(value => Number(value.toFixed(6))) };
}
zones.features.sort((a, b) => a.properties.zip.localeCompare(b.properties.zip));
const keys = new Set(zones.features.map(f => f.properties.zip));
if (keys.size !== zones.features.length || Object.keys(counts).some(zip => !keys.has(zip))) {
    throw new Error('Expected a unique Census area for each eligible ZIP code.');
}
await writeFile(directory + 'nyc-zctas.geojson', JSON.stringify(zones) + '\n');
await writeFile(directory + 'parking-hours.json', JSON.stringify(counts) + '\n');
