import '@urban-toolkit/autk-ui/styles.css';
import { AutkMap } from '@urban-toolkit/autk-map';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { layerPanel, legendPanel, selectionToolbar } from '@urban-toolkit/autk/map-ui';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';

const host = document.querySelector<HTMLElement>('#app')!;
host.style.height = '580px';
const canvas = document.createElement('canvas');
canvas.style.cssText = 'width:100%; height:100%; display:block';
canvas.setAttribute('aria-label', 'Manhattan neighborhoods');

// Example focus
const map = new AutkMap(canvas, { showUi: false });
const layers = layerPanel(map.controls.layers);
const legend = legendPanel(map.controls.legend);
const drawing = selectionToolbar(map.controls.selection, { flow: false });
const view = ui.overlay({ content: canvas, topCenter: drawing });
const layout = ui.workspaceLayout({
  title: 'Neighborhood area',
  panels: {
    map: { content: view, desktop: 'background' },
    layers: { content: layers, desktop: 'right', mobile: 'inspector' },
    scale: { content: legend, desktop: 'bottom', mobile: 'pinned' },
  },
  desktop: { right: { width: 330, resizable: true, collapsible: true } },
  mobile: { below: 720 },
});
host.append(layout.element);
// End focus
onExampleDispose(() => {
  drawing.dispose();
  layers.dispose();
  legend.dispose();
  map.destroy();
  layout.dispose();
  view.dispose();
});

async function load() {
  await map.init();
  const response = await fetch(import.meta.env.BASE_URL + 'data/mnt_neighs_proj.geojson');
  if (!response.ok) throw new Error('Unable to load the neighborhood boundaries.');
  map.loadCollection('Neighborhoods', { collection: await response.json(), property: 'properties.shape_area' });
  map.updateColorMap('Neighborhoods', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
  map.updateRenderInfo('Neighborhoods', { isColorMap: true });
  map.createNamedSelection('Study area');
  map.fitBounds();
  map.draw();
}
void load().catch(error => { host.textContent = String(error); });
