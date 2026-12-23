import { test } from 'vitest';
import { gpuCase } from '../../../fixtures/webgpu';
import { AutkMap } from '@urban-toolkit/autk-map';
import { layerPanel, legendPanel, selectionToolbar } from '@urban-toolkit/autk/map-ui';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';

/** Exercise both presentations on the same map, including updates from outside either view. */
async function runWebGpuCases() {
  const host = document.createElement('div');
  host.style.cssText = 'position:relative;width:600px;height:420px';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'width:100%;height:100%';
  host.append(canvas);
  document.body.append(host);
  const map = new AutkMap(canvas, { showUi: false });
  const layers = layerPanel(map.controls.layers);
  const legend = legendPanel(map.controls.legend);
  const tools = selectionToolbar(map.controls.selection, { flow: false });
  document.body.append(layers.element, legend.element, tools.element);
  function check(value: boolean, message: string) {
    if (!value) throw new Error(message);
  }
  try {
    await map.init();
    map.loadCollection('Stops', {
      type: 'points',
      sourceCrs: 'EPSG:4326',
      property: 'properties.count',
      collection: {
        type: 'FeatureCollection',
        features: [0, 1].map((i) => ({
          type: 'Feature',
          properties: { count: i },
          geometry: { type: 'Point', coordinates: [i, i] },
        })),
      },
    });
    map.updateColorMap('Stops', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
    map.updateRenderInfo('Stops', { isColorMap: true });
    check(!legend.element.hidden && legend.element.textContent!.includes('Stops'), 'No integrated scale');
    const visibility = layers.element.querySelector<HTMLButtonElement>('.autk-layer-name')!;
    visibility.click();
    check(!map.controls.layers.getState()[0].visible, 'Visibility command failed');
    map.controls.layers.setVisible('Stops', true);
    check(visibility.getAttribute('aria-pressed') === 'true', 'External visibility update failed');
    check(!host.querySelector('[id^="autkMapUi-"]'), 'Unexpected floating menu');
    map.updateUi({ menu: true, legend: true });
    host.querySelector<HTMLElement>('[id^="autkMapUi-"]')!.click();
    const selector = '[aria-label="Show legend for Stops"]';
    host.querySelector<HTMLButtonElement>(selector)!.click();
    check(legend.element.hidden && map.controls.legend.getState() === null, 'Native dismissal did not propagate');
    layers.element.querySelector<HTMLButtonElement>(selector)!.click();
    check(
      host.querySelector(selector)?.getAttribute('aria-pressed') === 'true',
      'Native button did not follow adapter',
    );
    map.updateUi(false);
    const named = map.createNamedSelection('Study area');
    const draw = tools.element.querySelector<HTMLButtonElement>('[data-selection-tool="rectangle"]')!;
    draw.click();
    check(
      map.selectionTool === 'rectangle' && draw.getAttribute('aria-pressed') === 'true',
      'Drawing requires native UI',
    );
    map.setSelectionTool('none');
    check(draw.getAttribute('aria-pressed') === 'false', 'External tool update failed');
    named.addPlace({
      kind: 'region',
      ring: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
      ],
    });
    tools.element.querySelector<HTMLButtonElement>('[data-selection-action="undo"]')!.click();
    check(named.isEmpty, 'Undo did not use the active selection');
    let count = 0;
    const off = map.controls.layers.subscribe(() => count++);
    off();
    map.removeLayer('Stops');
    check(!count && !layers.element.childElementCount && legend.element.hidden, 'Layer removal or unsubscribe failed');
    return { status: 'passed', checks: ['visibility', 'shared scale', 'drawing', 'undo', 'removal', 'unsubscribe'] };
  } finally {
    tools.dispose();
    layers.dispose();
    legend.dispose();
    map.destroy();
    host.remove();
  }
}

test('native and integrated controls share layer visibility, legend, selection and undo', gpuCase(runWebGpuCases));
