import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { keys, makeLots, preset, sampleOf } from './lots.mjs';
import { matching } from './ranges.mjs';
import { brushSnapshot, filterFor, presetSnapshot, selectionIntent } from './selection-intent.mjs';

export async function mount(root) {
  const get = selector => root.querySelector(selector);
  const lots = makeLots(), sample = sampleOf(lots);
  const initial = presetSnapshot(sample, preset);
  const plotted = new Set(sample.features.map(f => f.autkId));
  const scope = get('#scope');
  const plot = new AutkPlot(get('#plot'), {
    type: 'scatterplot', collection: sample,
    attributes: { axis: ['area', 'height'] },
    events: [PlotEvent.BRUSH], width: get('#plot').clientWidth, height: 310,
    margins: { top: 18, right: 26, bottom: 42, left: 56 },
  });
  let map, snapshot = initial;
  const rows = lots.features.map(feature => {
    const row = get('tbody').insertRow();
    const { lot, area, height } = feature.properties;
    for (const cell of [lot, area, height, plotted.has(feature.autkId) ? 'Yes' : 'No']) {
      row.insertCell().textContent = String(cell);
    }
    row.insertCell().textContent = '—';
    return row;
  });

  // Only the app chooses the population. Neither view calls the other.
  function render() {
    const source = scope.value === 'sample' ? sample : lots;
    const filter = filterFor(selectionIntent(snapshot, scope.value));
    const matches = filter ? matching(source, filter) : [];
    const ids = matches.map(f => f.autkId);
    map?.setSelection('lots', ids);
    map?.draw();
    rows.forEach((row, i) => row.classList.toggle('match', ids.includes(lots.features[i].autkId)));
    get('output').textContent = filter
      ? `${matches.length} of ${source.features.length} match · ${keys(matches).join(', ') || 'None'}`
      : 'Selection cleared';
  }

  // The source plot already displays the brush. Sending setSelection back
  // to it would replace that brush with an external highlight.
  plot.events.on(PlotEvent.BRUSH, event => {
    if (event.phase !== 'end' || event.source !== 'pointer') return;
    snapshot = brushSnapshot(event);
    render();
  });
  function reset(next) {
    snapshot = next;
    plot.setSelection(snapshot?.ids ?? []);
    render();
  }
  get('#preset').onclick = () => reset(initial);
  get('#clear').onclick = () => reset(null);
  scope.onchange = render;
  get('#volume').onclick = async () => {
    const button = get('#volume');
    button.disabled = true;
    try {
      const { updateVolumes } = await import('./volume.mjs');
      const result = await updateVolumes(lots, lots.features.map(f => f.autkId));
      // The scatterplot only reads area and height. Keep its current brush.
      map?.updateThematic('lots', { collection: result, property: 'properties.compute.volume' });
      const values = new Map(result.features.map(f => [f.autkId, f.properties.compute.volume]));
      map?.updateRenderInfo('lots', { isColorMap: true });
      rows.forEach((row, i) => {
        row.cells[4].textContent = values.get(lots.features[i].autkId).toLocaleString('en-US');
      });
      get('#measure').textContent = 'Volumes computed for all six lots. The brush only changes the highlights.';
    } catch (error) {
      get('#measure').textContent = 'WebGPU computation unavailable. ' + error.message;
      button.disabled = false;
    }
  };
  reset(initial);

  // Plot and the results table remain usable if this optional WebGPU view fails.
  try {
    const { AutkMap } = await import('@urban-toolkit/autk-map');
    map = new AutkMap(get('canvas'), { showUi: false });
    await map.init();
    map.loadCollection('lots', { collection: lots });
    map.updateRenderInfo('lots', { color: { r: 82, g: 130, b: 159, alpha: 1 } });
    map.fitBounds();
  } catch (error) {
    map?.destroy();
    map = undefined;
    get('canvas').hidden = true;
    get('#map-note').textContent = 'Map unavailable. The table shows all lots. ' + error.message;
  }
  render();
  return { plot, map, dispose() { map?.destroy(); plot.destroy(); } };
}

if (document.querySelector('main #scope')) {
  const app = await mount(document.querySelector('main'));
  window.addEventListener('pagehide', event => { if (!event.persisted) app.dispose(); });
}
