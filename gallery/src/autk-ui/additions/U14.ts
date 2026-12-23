import '@urban-toolkit/autk-ui/styles.css';
import { choices, decimal } from '@urban-toolkit/autk-ui';
import { bindRange, button } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const buildings = document.querySelector<HTMLInputElement>('#opacity')!;
  const districts = document.querySelector<HTMLInputElement>('#district-opacity')!;
  const view = choices({
    buildings: decimal({ min: 0, max: 1, fallback: buildings.valueAsNumber }),
    districts: decimal({ min: 0, max: 1, fallback: districts.valueAsNumber }),
  });
  const initial = view.value;
  // Example focus
  const range = { min: 0, max: 1, step: 0.01 };
  const stopBuildings = bindRange(view, 'buildings', { ...range, input: buildings, label: 'Building opacity' });
  const stopDistricts = bindRange(view, 'districts', { ...range, input: districts, label: 'District opacity' });
  // End focus
  const reset = button({
    label: 'Reset opacity',
    onClick() {
      view.update(initial);
      // Reuse the map's existing opacity and percentage handlers.
      for (const input of [buildings, districts]) input.dispatchEvent(new Event('input', { bubbles: true }));
    },
  });
  document.querySelector('.opacity-toolbar')!.append(reset.element);
  return () => {
    stopBuildings();
    stopDistricts();
    buildings.removeAttribute('aria-label');
    districts.removeAttribute('aria-label');
    reset.dispose();
    reset.element.remove();
  };
}
