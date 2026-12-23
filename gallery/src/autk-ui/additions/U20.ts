import '@urban-toolkit/autk-ui/styles.css';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { layerPanel } from '@urban-toolkit/autk/map-ui';

export default function enhance({ map }: { map: AutkMap }) {
  const controls = document.querySelector('.variant-controls')!;
  // Example focus
  const layers = layerPanel(map.controls.layers);
  controls.append(layers.element);
  // End focus
  return () => {
    layers.dispose();
    layers.element.remove();
  };
}
