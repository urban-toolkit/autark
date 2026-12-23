import '@urban-toolkit/autk-ui/styles.css';
import { resultComparison } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const resolution = document.querySelector<HTMLSelectElement>('select[data-variant-parameter="variant"]')!;
  const baseline = 60 * 60;
  // Example focus
  const cells = resultComparison({
    baseline: { label: '60 × 60 grid', value: baseline.toLocaleString('en-US') },
    proposed: { label: 'Grid cells', value: '' }, change: { label: 'Extra cells', value: '' },
  });
  // End focus
  cells.element.setAttribute('role', 'status');
  document.querySelector('.variant-controls')!.append(cells.element);

  function update() {
    const [rows, columns] = resolution.selectedOptions[0].text.split(' × ').map(Number);
    const total = rows * columns;
    cells.proposed.value.textContent = total.toLocaleString('en-US');
    cells.change.value.textContent = (total - baseline).toLocaleString('en-US');
  }
  update();
  resolution.addEventListener('change', update);
  return () => {
    resolution.removeEventListener('change', update);
    cells.element.remove();
  };
}
