// One WGS84 region across two different event schemas. No application or data files are changed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { csvParse } from 'd3';
import { NamedSelection, pointInRing } from '@urban-toolkit/autk-core';
import { AutkDb, selectionSql } from '@urban-toolkit/autk-db';

const ring = [
  [-74, 40.75],
  [-73.97, 40.75],
  [-73.97, 40.77],
  [-74, 40.77],
  [-74, 40.75],
];
const region = new NamedSelection('Midtown study rectangle', '#27689a');
region.addPlace({ kind: 'region', ring });

// Taxi timestamps are New York wall time. Flickr records use UTC with second precision.
const local = ['2013-01-01', '2013-02-01'];
const utc = local.map((date) =>
  Temporal.PlainDate.from(date).toZonedDateTime('America/New_York').toInstant().toString(),
);
const cases = [
  { file: 'taxivis/trips-2013-01-1pct.csv', role: 'pickup', time: 'pickup_t', bounds: local, xy: ['px', 'py'] },
  { file: 'urban-pulse/nyc-events.csv', role: 'event', time: 'timestamp', bounds: utc, xy: ['longitude', 'latitude'] },
];

const db = new AutkDb();
try {
  await db.init();
  for (const {
    file,
    role,
    time,
    bounds: [start, end],
    xy: [x, y],
  } of cases) {
    const csv = readFileSync(new URL('../public/data/' + file, import.meta.url), 'utf8');
    const rows = csvParse(csv, (row, index) => {
      if (row[time] < start || row[time] >= end) return null;
      const lon = Number(row[x]);
      const lat = Number(row[y]);
      assert(Number.isFinite(lon) && Number.isFinite(lat));
      return [index, lon, lat];
    });
    const table = role + '_study';
    await db.loadCsv({ csvObject: [['source_row', x, y], ...rows], outputTableName: table });
    const predicate = selectionSql(region, { [role]: { location: [x, y] } }, { at: [role] });
    const matches = await db.rawQuery({
      query: `SELECT source_row FROM ${table} WHERE ${predicate} ORDER BY source_row`,
      output: { type: 'RETURN_OBJECT' },
    });
    const expected = rows.filter(([, lon, lat]) => pointInRing([lon, lat], ring)).map(([id]) => id);
    assert(expected.length > 0 && expected.length < rows.length);
    assert.deepEqual(
      matches.map((row) => Number(row.source_row)),
      expected,
    );
    console.log({ role, start, end, inWindow: rows.length, inRegion: expected.length });
  }
} finally {
  await db.destroy();
}
