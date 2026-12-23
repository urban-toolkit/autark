import '@urban-toolkit/autk-ui/styles.css';
import { choices, flag } from '@urban-toolkit/autk-ui';
import { switch as toggle } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const workspace = document.querySelector<HTMLElement>('#app')!;
  const table = document.querySelector<HTMLElement>('#plot')!;
  // Example focus
  const view = choices({ records: flag() });
  view.set('records', true);
  const control = toggle(view, 'records', { label: 'Show records' });
  // End focus
  document.querySelector('#map-help')!.append(control.element);

  const stop = view.onChange(({ records }) => {
    table.style.display = records ? '' : 'none';
    workspace.style.gridTemplateColumns = records ? '' : 'minmax(0, 1fr)';
  });
  return () => {
    view.set('records', true);
    stop();
    control.dispose();
    control.element.remove();
  };
}
