import '@urban-toolkit/autk-ui/styles.css';
import { button, modal } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const stage = document.querySelector('.map-stage')!;
  // Example focus
  const summary = modal({ title: 'Layer appearance' });
  stage.append(summary.element);
  // End focus
  const review = button({ label: 'Review layers', onClick() {
    const buildings = document.querySelector('#opacity-value')!.textContent;
    const districts = document.querySelector('#district-opacity-value')!.textContent;
    const borders = document.querySelector<HTMLInputElement>('#show-borders')!.checked;
    summary.body.textContent = 'Buildings ' + buildings + ' · Districts ' + districts + ' · Borders ' + (borders ? 'on' : 'off');
    summary.setOpen(true);
  } });
  document.querySelector('#map-help')!.append(review.element);
  return () => {
    summary.dispose();
    review.dispose();
    review.element.remove();
  };
}
