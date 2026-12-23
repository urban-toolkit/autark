import { test } from 'vitest';
import { gpuCase } from '../../../../../../test/fixtures/webgpu';
import { ColorMapDomainStrategy } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { FeatureCollection } from 'geojson';
import { UrbaneApp } from '../../../../../src/urbane/src/app';
import { UrbaneMap } from '../../../../../src/urbane/src/map';
import { UrbanePlots } from '../../../../../src/urbane/src/plot';

/** Exercise the shared legend model and axis labels with a small, already scored population. */
async function runWebGpuCases() {
  const host = document.createElement('div');
  const canvas = document.createElement('canvas');
  const chart = document.createElement('div');
  const table = document.createElement('div');
  for (const view of [canvas, chart, table]) {
    view.style.cssText = 'width:520px;height:260px';
    host.append(view);
  }
  document.body.append(host);
  const app = new UrbaneApp();
  const legend = document.createElement('div');
  host.append(legend);
  const view = new UrbaneMap(canvas, legend);
  const map = (view as unknown as { map: AutkMap }).map;
  const neighborhoods: FeatureCollection = {
    type: 'FeatureCollection',
    features: [1000, 1010].map((x, i) => ({
      type: 'Feature',
      properties: {
        ntaname: String(i),
        compute: { score: i },
        sjoin: { count: { subway: 1 - i }, avg: { skyExposure: i } },
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [x, 0],
            [x + 5, 0],
            [x + 5, 5],
            [x, 5],
            [x, 0],
          ],
        ],
      },
    })),
  };
  const score = 'compute.score';
  const subway = 'sjoin.count.subway';
  const axis = (field: string) => chart.querySelector<SVGElement>(`[data-autk-axis="${field}"]`)!;
  const toggle = () => map.controls.layers.toggleLegend('neighborhoods');
  const check = (condition: boolean, message: string) => {
    if (!condition) throw new Error(message);
  };
  try {
    await map.init();
    map.loadCollection('neighborhoods', { collection: neighborhoods, type: 'polygons' });
    // Start immediately after data loading, leaving the production coordination code in place.
    Object.assign(app, {
      map: view,
      plots: new UrbanePlots(chart, table),
      neighborhoods,
      datasets: ['subway'],
      dimensions: [score, subway],
    });
    const ready = app as unknown as { connectColors(): void; reloadPlots(): void };
    ready.connectColors();
    ready.reloadPlots();
    app.updateThematic(score);
    const changes: string[] = [];
    app.onChange = () => changes.push(app.thematicColumn);
    const original = axis(subway);
    original.dispatchEvent(new MouseEvent('click'));
    check(app.thematicColumn === subway, 'An axis click should change the active field');
    check(!host.querySelector('[id^="autkMapUi-"]'), 'Urbane should have no native layer menu');
    check(legend.textContent!.includes('neighborhoods'), 'The integrated legend follows the active scale');
    toggle();
    check(
      app.thematicColumn === 'none' && original.getAttribute('aria-pressed') === 'false',
      'Hiding the legend should clear the axis',
    );
    toggle();
    check(
      app.thematicColumn === subway && original.getAttribute('aria-pressed') === 'true',
      'Showing the legend should restore the same field',
    );
    map.updateThematic('neighborhoods', { collection: neighborhoods, property: 'properties.compute.score' });
    check(axis(score).getAttribute('aria-pressed') === 'true', 'Map field changes should activate the matching axis');
    map.updateColorMap('neighborhoods', {
      colorMap: {
        type: 'sequential',
        colors: ['#0000ff', '#00ff00'],
        domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 1] },
      },
    });
    check(
      getComputedStyle(chart.querySelector('.autkMark')!).stroke === 'rgb(0, 0, 255)',
      'Plot should use the map palette',
    );
    check(
      original.isConnected && changes.join() === [subway, 'none', subway, score].join(),
      'Each field change should reach controls once without rebuilding the chart',
    );
    return {
      status: 'passed',
      checks: ['axis to layer', 'legend toggle and restore', 'map field and scale to plot', 'no echoes'],
    };
  } finally {
    map.destroy();
    host.remove();
  }
}

test('urbane colors', gpuCase(runWebGpuCases));
