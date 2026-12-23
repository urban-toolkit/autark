import '@urban-toolkit/autk-ui/styles.css';
import { gridLayout } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const host = document.querySelector('#plotBody')!;
  const scatter = host.querySelector('#plotScatter')!;
  const histogram = host.querySelector('#plotHistogram')!;
  // Example focus
  const grid = gridLayout({ columns: ['1fr'], rows: ['auto', 'auto'], areas: ['bins', 'points'] });
  grid.slots.bins.append(histogram);
  grid.slots.points.append(scatter);
  // End focus
  host.append(grid.element);
  return () => {
    host.append(scatter, histogram);
    grid.dispose();
    grid.element.remove();
  };
}
