import '@urban-toolkit/autk-ui/styles.css';
import type { AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection } from 'geojson';
import { type AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { stat } from '@urban-toolkit/autk-ui/dom';

export default function enhance({ plot, collection }: { plot: AutkPlot; collection: FeatureCollection }) {
  // Example focus
  const share = stat({ label: 'Share selected', value: '0%' });
  function showShare(count: number) {
    share.value.textContent = Math.round(100 * count / collection.features.length) + '%';
  }
  // End focus
  share.element.setAttribute('role', 'status');
  document.querySelector('#plot .panel-header')!.append(share.element);
  function update({ selection, phase }: { selection: readonly AutkId[]; phase?: string }) {
    if (phase === 'end') showShare(selection.length);
  }
  plot.events.on(PlotEvent.BRUSH_X, update);
  return () => {
    plot.events.off(PlotEvent.BRUSH_X, update);
    share.element.remove();
  };
}
