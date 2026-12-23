import '@urban-toolkit/autk-ui/styles.css';
import { bindUrl, choices, decimal } from '@urban-toolkit/autk-ui';

export default function enhance() {
  const buildings = document.querySelector<HTMLInputElement>('#opacity')!;
  const districts = document.querySelector<HTMLInputElement>('#district-opacity')!;
  const opacity = (fallback: number) => decimal({ min: 0, max: 1, fallback });
  // Example focus
  const view = choices({ buildings: opacity(0.75), districts: opacity(0.30) });
  const unbind = bindUrl(view, { part: 'hash' });
  // End focus
  function restore() {
    buildings.valueAsNumber = view.value.buildings;
    districts.valueAsNumber = view.value.districts;
    for (const slider of [buildings, districts]) slider.dispatchEvent(new Event('input'));
  }
  function save() {
    view.update({ buildings: buildings.valueAsNumber, districts: districts.valueAsNumber }, { source: 'slider' });
  }
  restore();
  const stop = view.onChange((_next, _prev, options) => {
    if (options.source !== 'slider') restore();
  });
  for (const slider of [buildings, districts]) slider.addEventListener('change', save);
  return () => {
    for (const slider of [buildings, districts]) slider.removeEventListener('change', save);
    stop();
    unbind();
  };
}
