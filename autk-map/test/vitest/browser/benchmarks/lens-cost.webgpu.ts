import { test } from 'vitest';
import type { FeatureCollection, Polygon } from 'geojson';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { AutkMap, type LensShape } from '../../../../src';

const size = 512;
const values = Float32Array.from({ length: size * size }, (_, i) => i % 256);
const warmups = 5;
const repeats = 30;
const buildings: FeatureCollection<Polygon> = {
  type: 'FeatureCollection',
  features: Array.from({ length: 10000 }, (_, i) => {
    const x = (i % 100) * 10 - 500;
    const y = Math.floor(i / 100) * 10 - 500;
    return {
      type: 'Feature',
      properties: { height: 5 + (i % 25) },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, y],
            [x + 7, y],
            [x + 7, y + 8],
            [x, y + 8],
            [x, y],
          ],
        ],
      },
    };
  }),
};

function shapeAt(kind: LensShape['type'], x: number, y: number, edges: number): LensShape {
  if (kind === 'rectangle') return { type: kind, bounds: [x, y, x + 200, y + 200] };
  if (kind === 'circle') return { type: kind, center: [x + 100, y + 100], radius: 100 };
  const ring = Array.from({ length: edges }, (_, i) => {
    const angle = (i * 2 * Math.PI) / edges;
    const radius = 90 + 10 * Math.cos(5 * angle);
    return [x + 100 + radius * Math.cos(angle), y + 100 + radius * Math.sin(angle)];
  });
  ring.push([...ring[0]]);
  return { type: kind, geometry: { type: 'Polygon', coordinates: [ring] } };
}

/** CPU preparation and queue completion are separate measurements. Neither is a display timestamp. */
async function measure(
  kind: LensShape['type'],
  count: number,
  scene: 'raster' | 'clip' | 'feature' = 'raster',
  edges = 4,
  layers = Math.max(1, count),
) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:640px;height:480px';
  document.body.append(canvas);
  const map = new AutkMap(canvas, { showUi: false });
  try {
    await map.init();
    if (scene !== 'raster') {
      map.loadCollection('0', { type: 'buildings', collection: buildings });
      if (count) map.updateRenderInfo('0', { lensId: '0', lensMode: scene });
    } else
      for (let i = 0; i < layers; i++) {
        map.loadCollection(String(i), {
          type: 'raster',
          property: 'band',
          collection: {
            type: 'FeatureCollection',
            bbox: [-500, -500, 500, 500],
            features: [
              { type: 'Feature', geometry: null, properties: { rasterResX: size, rasterResY: size, band: values } },
            ],
          },
        });
        if (count) map.updateRenderInfo(String(i), { lensId: String(i) });
      }
    map.fitBounds();
    map.draw();
    const queue = map.renderer.device.queue;
    const updates = [],
      cpu = [],
      completed = [];
    for (let n = 0; n < warmups + repeats; n++) {
      const start = performance.now();
      for (let i = 0; i < count; i++) {
        const x = -300 + n * 4 + i * 50,
          y = -100 + i * 20;
        map.lenses.set(String(i), { shape: shapeAt(kind, x, y, edges) });
      }
      const updateTime = performance.now() - start;
      const frames = map.renderStats.frameCount;
      map.requestRender();
      await new Promise(requestAnimationFrame);
      await queue.onSubmittedWorkDone();
      if (map.renderStats.frameCount <= frames) throw new Error('No frame submitted');
      if (n >= warmups) {
        updates.push(updateTime);
        cpu.push(map.renderStats.lastFrameCpuMs);
        completed.push(performance.now() - start);
      }
    }
    function summary(values: number[]) {
      values.sort((a, b) => a - b);
      return { median: values[Math.floor(values.length / 2)], p95: values[Math.ceil(values.length * 0.95) - 1] };
    }
    return {
      scene,
      kind,
      count,
      layers,
      edges: kind === 'polygon' ? edges : undefined,
      updateCpuMs: summary(updates),
      frameCpuMs: summary(cpu),
      includingAnimationWaitAndQueueMs: summary(completed),
    };
  } finally {
    map.destroy();
    canvas.remove();
  }
}

test(
  'lens frame costs',
  gpuCase(async () => {
    const samples = [];
    for (const count of [0, 1, 4, 8]) samples.push(await measure('rectangle', count));
    for (const shape of ['circle', 'polygon'] as const) samples.push(await measure(shape, 1));
    for (const layers of [4, 8]) samples.push(await measure('rectangle', 0, 'raster', 4, layers));
    for (const edges of [64, 256]) samples.push(await measure('polygon', 1, 'raster', edges));
    samples.push(await measure('rectangle', 0, 'clip'));
    for (const mode of ['clip', 'feature'] as const) samples.push(await measure('rectangle', 1, mode));
    return { size, buildings: buildings.features.length, warmups, repeats, samples };
  }),
  120000,
);
