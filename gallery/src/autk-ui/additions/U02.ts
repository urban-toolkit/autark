import '@urban-toolkit/autk-ui/styles.css';
import type { AutkId } from '@urban-toolkit/autk-core';
import type { AutkMap } from '@urban-toolkit/autk-map';
import type { AutkPlot } from '@urban-toolkit/autk-plot';
import { linked } from '@urban-toolkit/autk-ui';
import { button } from '@urban-toolkit/autk-ui/dom';

export default function enhance({ map, plot }: { map: AutkMap; plot: AutkPlot }) {
  // Example focus
  const selection = linked<AutkId[]>({ initial: [] });
  const offMap = selection.connect('map', ids => map.setSelection('neighborhoods', ids));
  const offPlot = selection.connect('plot', ids => plot.setSelection(ids));
  // End focus
  const clear = button({ label: 'Clear selection', onClick() {
    plot.setBrushExtent(null);
    selection.publish([]);
  } });
  document.querySelector('#plot .panel-header')!.append(clear.element);
  return () => {
    offMap();
    offPlot();
    clear.dispose();
    clear.element.remove();
  };
}
