import '@urban-toolkit/autk-ui/styles.css';
import type { AutkMap } from '@urban-toolkit/autk-map';
import { choices, flag } from '@urban-toolkit/autk-ui';
import { checkbox } from '@urban-toolkit/autk-ui/dom';

export default function enhance({ map }: { map: AutkMap }) {
  // Example focus
  const view = choices({ borders: flag() });
  view.set('borders', true);
  const control = checkbox(view, 'borders', { label: 'Show community borders' });
  // End focus
  document.querySelector('.choice-group')!.after(control.element);

  const stop = view.onChange(({ borders }) => {
    map.updateRenderInfo('community-areas', { showBorders: borders });
  });
  return () => {
    stop();
    control.dispose();
    control.element.remove();
  };
}
