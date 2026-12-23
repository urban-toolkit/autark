import { expect, it } from 'vitest';
import { choices, polygonsParam, ringParam, ringsParam } from '../../../../src/index';

it('preserves Shadows precision and geographic bounds and Urban Pulse independent regions', () => {
  const shadows = ringParam({ digits: 5, geographic: true });
  const open = '-74.00001,40.00000,-73.00000,40.00000,-73.00000,41.00000';
  expect(shadows.format(shadows.parse(open))).toBe(open);
  expect(shadows.parse('181,0,1,0,1,1')).toBeNull();
  const pulse = ringsParam({ digits: 4 });
  const regions = '0.0000,0.0000,1.0000,0.0000,1.0000,1.0000;2.0000,2.0000,3.0000,2.0000,3.0000,3.0000,2.0000,2.0000';
  expect(pulse.parse(regions).map(r => r.length)).toEqual([3, 4]);
  expect(pulse.format(pulse.parse(regions))).toBe(regions);
});

it('keeps holes with their exterior and rejects invalid boundaries atomically', () => {
  const polygons = polygonsParam({ digits: 0, requireClosed: true });
  const raw = '0,0,10,0,10,10,0,0;2,1,3,2,3,1,2,1|20,20,30,20,30,30,20,20';
  expect(polygons.parse(raw).map(p => p.length)).toEqual([2, 1]);
  expect(polygons.format(polygons.parse(raw))).toBe(raw);
  expect(polygons.parse(raw + ';0,0,1,0,1,1')).toEqual([]);
  expect(polygons.parse(raw + '|')).toEqual([]);
});

it('rejects empty coordinates and a ring that collapses at link precision', () => {
  const ring = ringParam({ digits: 5, requireClosed: true, separator: '/' });
  const tiny = '-74,40/-73.999999,40/-74,40.000001/-74,40';
  expect(ring.parse('0,0/1,/1,1/0,0')).toBeNull();
  expect(choices({ ring }).read(new URLSearchParams({ ring: tiny })).ring).toBeNull();
  expect(() => ring.format([[-74, 40], [-73.999999, 40], [-74, 40.000001], [-74, 40]])).toThrow(/collapses/);
});
