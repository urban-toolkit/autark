import '@urban-toolkit/autk-ui/styles.css';
import { bindPopover, button } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const select = document.querySelector<HTMLSelectElement>('select[data-variant-parameter="variant"]')!;
  const field = select.closest('label')!;
  const trigger = button({ label: 'Coloring', onClick: () => picker.toggle() });
  const panel = document.createElement('div');
  panel.className = 'autk-popover autk-popover-body';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Coloring');
  panel.style.setProperty('--autk-popover-width', '390px');
  field.style.flexWrap = 'wrap';
  select.style.maxWidth = '100%';
  field.before(trigger.element, panel);
  panel.append(field);

  // Example focus
  const picker = bindPopover(panel, {
    anchor: trigger.element, topLayer: true, placement: 'bottom-start',
  });
  // End focus
  function showColoring() {
    trigger.element.textContent = 'Coloring · ' + select.selectedOptions[0].text;
    picker.close();
  }
  showColoring();
  select.addEventListener('change', showColoring);
  return () => {
    select.removeEventListener('change', showColoring);
    picker.dispose();
    trigger.dispose();
    field.style.removeProperty('flex-wrap');
    select.style.removeProperty('max-width');
    trigger.element.replaceWith(field);
    panel.remove();
  };
}
