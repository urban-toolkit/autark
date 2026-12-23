import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { getFeatures, type AutkId } from '@urban-toolkit/autk-core';
import { type AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { type AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { drawer } from '@urban-toolkit/autk-ui/dom';

export default function enhance({ map, plot, collection }: { map: AutkMap; plot: AutkPlot; collection: FeatureCollection }) {
  const stage = document.querySelector('.map-stage')!;
  // Example focus
  const info = drawer({ title: 'Selected neighborhoods', side: 'right', open: false });
  stage.append(info.element);
  // End focus
  function update({ selection }: { selection: readonly AutkId[] }) {
    const features = getFeatures(collection, selection);
    info.body.textContent = features.map(feature => feature.properties?.ntaname).join(', ');
    info.setOpen(features.length > 0);
  }
  map.events.on(MapEvent.CLICK, update);
  plot.events.on(PlotEvent.CLICK, update);
  return () => {
    map.events.off(MapEvent.CLICK, update);
    plot.events.off(PlotEvent.CLICK, update);
    info.dispose();
  };
}
