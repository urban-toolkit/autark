import '@urban-toolkit/autk-ui/styles.css';
import { dropdownButton } from '@urban-toolkit/autk-ui/dom';

export default function enhance() {
  const select = document.querySelector<HTMLSelectElement>('#variant')!;
  const field = select.closest('label')!;
  function choose(option: HTMLOptionElement) {
    option.selected = true;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    showStyle();
  }
  // Example focus
  const items = [...select.options].map(option => ({
    label: option.text, onClick: () => choose(option),
  }));
  const menu = dropdownButton({ label: 'Map style', items });
  // End focus
  function showStyle() {
    menu.trigger.textContent = 'Map style · ' + select.selectedOptions[0].text;
  }
  showStyle();
  field.style.display = 'none';
  field.after(menu.element);
  return () => {
    menu.dispose();
    menu.element.remove();
    field.style.removeProperty('display');
  };
}
