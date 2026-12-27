// Run from the repository root with the downloaded NYC Open Data borough file.
import { readFile, writeFile } from 'node:fs/promises';
import { booleanValid, simplify, truncate } from '@turf/turf';

const source = JSON.parse(await readFile(process.argv[2], 'utf8'));
const boroughs = truncate(simplify(source, { tolerance: 0.0001, highQuality: true }), { precision: 6 });
if (boroughs.features.length !== 5 || !boroughs.features.every(feature => booleanValid(feature))) {
    throw new Error('Expected five valid borough boundaries.');
}
for (const feature of boroughs.features) feature.properties = { name: feature.properties.boroname };
await writeFile('gallery/public/data/nyc-boroughs.geojson', JSON.stringify(boroughs) + '\n');
