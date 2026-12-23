import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import { computeScore } from '../../../../../src/urbane/src/compute-score';
import { computeImpact, VIEW_DIRECTIONS, VIEW_HEIGHTS } from '../../../../../src/urbane/src/compute-impact';

function building(id: string, x: number, height: number): Feature<Polygon> {
  return {
    type: 'Feature',
    properties: { building_id: id, height },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [x, 0],
          [x + 20, 0],
          [x + 20, 20],
          [x, 20],
          [x, 0],
        ],
      ],
    },
  };
}

async function runWebGpuCases() {
  const population: FeatureCollection = {
    type: 'FeatureCollection',
    features: Array.from({ length: 1025 }, (_, i) => ({
      ...building(String(i), i * 20, 15),
      autkId: 3000 - i,
      properties: {
        sjoin: {
          count: { noise_norm: (i % 13) / 12, shops_norm: (i % 7) / 6 },
          avg: { skyExposure_norm: (i % 5) / 4 },
        },
        csvNormalized: { access: (i % 11) / 10 },
      },
    })),
  };
  const original = JSON.stringify(population);
  const start = performance.now();
  let maxScoreError = 0;
  for (const disabled of [false, true]) {
    const scored = await computeScore(
      population,
      ['noise', 'shops'],
      [0.4, 0.3],
      0.2,
      [{ id: 'access', weight: 0.1 }],
      disabled ? ['sjoin.count.noise', 'sjoin.avg.skyExposure', 'csv.access'] : undefined,
    );
    if (scored.features.length !== population.features.length) throw new Error('Missing scores');
    scored.features.forEach((feature, i) => {
      if (Reflect.get(feature, 'autkId') !== 3000 - i) throw new Error('Score identity mismatch');
      const expected =
        0.4 * (1 - (i % 13) / 12) + (disabled ? 0 : (0.3 * (i % 7)) / 6) + (0.2 * (i % 5)) / 4 + (0.1 * (i % 11)) / 10;
      maxScoreError = Math.max(maxScoreError, Math.abs(feature.properties!.compute.score - expected));
    });
  }
  const scoreMs = performance.now() - start;
  if (!(maxScoreError <= 1e-6) || JSON.stringify(population) !== original) throw new Error('Invalid weighted scores');

  // A taller wall between the observer and the neighbor covers its entire angular extent.
  const site = building('site', 100, 60);
  const buildings: FeatureCollection = {
    type: 'FeatureCollection',
    features: [site, building('observer', 0, 30), building('behind', 200, 30)],
  };
  const impactStart = performance.now();
  const unchanged = await computeImpact(buildings, 'site', 'observer', site);
  if (unchanged.length !== 2 || unchanged.some((row) => row.delta !== 0 || (row.coverage?.delta ?? 0) !== 0))
    throw new Error('Identical buildings changed visibility');
  const removal = await computeImpact(buildings, 'site', 'observer', null);
  const wall = removal.find((row) => row.id === 'site')!;
  const revealed = removal.find((row) => row.id === 'behind')!;
  if (!(
    wall.existing > 0 &&
    wall.proposed === 0 &&
    wall.coverage!.existing > 0 &&
    wall.coverage!.proposed === 0 &&
    revealed.existing === 0 &&
    revealed.proposed > 0 &&
    revealed.coverage!.existing === 0 &&
    revealed.coverage!.proposed > 0
  ))
    throw new Error('Unexpected occlusion after removal: ' + JSON.stringify(removal));
  for (const row of removal) {
    const views = (Math.abs(row.delta) * VIEW_DIRECTIONS * VIEW_HEIGHTS) / 100;
    if (!(Math.abs(views - Math.round(views)) < 1e-5 && Math.abs(row.coverage!.delta) < Math.abs(row.delta)))
      throw new Error('Inconsistent camera counts or pixel fractions');
  }
  return {
    scores: population.features.length * 2,
    maxScoreError,
    scoreMs,
    impactMs: performance.now() - impactStart,
    removal,
  };
}

test('urbane results', gpuCase(runWebGpuCases));
