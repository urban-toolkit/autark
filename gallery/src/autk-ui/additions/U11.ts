import '@urban-toolkit/autk-ui/styles.css';
import type { AutkId } from '@urban-toolkit/autk-core';
import { type AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { type AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { stat } from '@urban-toolkit/autk-ui/dom';

export default function enhance({ map, plot }: { map: AutkMap; plot: AutkPlot }) {
  // Example focus
  const count = stat({ label: 'Selected neighborhoods', value: String(plot.selection.length) });
  count.element.setAttribute('role', 'status');
  // End focus
  document.querySelector('#plot .panel-header')!.append(count.element);

  function update({ selection }: { selection: readonly AutkId[] }) {
    count.value.textContent = String(selection.length);
  }
  map.events.on(MapEvent.CLICK, update);
  plot.events.on(PlotEvent.CLICK, update);
  return () => {
    map.events.off(MapEvent.CLICK, update);
    plot.events.off(PlotEvent.CLICK, update);
    count.element.remove();
  };
}
