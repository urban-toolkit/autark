import '@urban-toolkit/autk-ui/styles.css';
import { choice, choices } from '@urban-toolkit/autk-ui';
import { segmented } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const workspace = document.querySelector('#app')!;
  const chart = document.querySelector('#plot')!;
  // Example focus
  const view = choices({ order: choice(['Map first', 'Chart first'], 'Map first') });
  const position = segmented(view, 'order', { label: 'Chart position', text: order => order });
  // End focus
  document.querySelector('#map-help')!.append(position.element);

  // Move the same chart so its brush and map selection survive the change.
  const stop = view.onChange(({ order }) => {
    if (order === 'Chart first') workspace.prepend(chart);
    else workspace.append(chart);
  });
  return () => {
    view.set('order', 'Map first');
    stop();
    position.dispose();
    position.element.remove();
  };
}
