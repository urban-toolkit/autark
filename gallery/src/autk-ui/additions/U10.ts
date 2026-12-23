import '@urban-toolkit/autk-ui/styles.css';
import { choice, choices } from '@urban-toolkit/autk-ui';
import { segmented } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const select = document.querySelector<HTMLSelectElement>('select[data-variant-parameter="variant"]')!;
  const field = select.closest('label')!;
  const labels = new Map([...select.options].map(option => [option.value, option.text]));
  // Example focus
  const view = choices({ layer: choice([...labels.keys()], select.value) });
  const layers = segmented(view, 'layer', { label: 'Show', text: key => labels.get(key)! });
  // End focus
  layers.element.style.flexWrap = 'wrap';
  field.style.display = 'none';
  field.after(layers.element);

  const stop = view.onChange(({ layer }) => {
    select.value = layer;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  return () => {
    stop();
    layers.dispose();
    layers.element.remove();
    field.style.removeProperty('display');
  };
}
