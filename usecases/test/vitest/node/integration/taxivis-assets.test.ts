import { readdir } from 'node:fs/promises';
import { expect, it } from 'vitest';

it('includes the bundled TaxiVis sample and keeps optional CSVs outside public data', async () => {
    const files = await readdir(new URL('../../../../public/data/taxivis/', import.meta.url));
    expect(files.filter(file => file.endsWith('.csv'))).toEqual(['trips-2013-01-1pct.csv']);
    expect(files.filter(file => file.endsWith('.geojson')).sort()).toEqual([
        'neighborhoods.geojson',
    ]);
});
