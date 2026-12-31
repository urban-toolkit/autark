import { reserveOptions } from '../layout/label-width';
import { observeContainer, validateSize } from '../layout/responsive';

export interface CompactSelectionOptions {
  label: string;
  /** Width of the containing layout below which the group becomes a native select. */
  below?: number;
  container?: HTMLElement;
}

/** Present an existing single-choice button group as a select without duplicating its actions. */
export function bindCompactSelection(element: HTMLElement, options: CompactSelectionOptions) {
  const { label, below = 420, container } = options;
  validateSize(below);
  const buttons = Array.from(element.querySelectorAll<HTMLButtonElement>(':scope > button'));
  const select = element.ownerDocument.createElement('select');
  select.className = 'autk-select autk-compact-choice';
  select.setAttribute('aria-label', label);
  select.hidden = true;
  buttons.forEach(() => {
    const option = element.ownerDocument.createElement('option');
    select.append(option);
  });
  function sync() {
    let selected = -1;
    buttons.forEach((button, index) => {
      const option = select.options[index];
      option.text = Array.from(button.childNodes, (child) => child.textContent?.trim())
        .filter(Boolean)
        .join(' ');
      option.disabled = button.disabled;
      option.hidden = button.hidden;
      if (button.getAttribute('aria-pressed') === 'true' || button.getAttribute('aria-current') === 'step')
        selected = index;
    });
    reserveOptions(select);
    select.selectedIndex = selected;
    select.disabled = buttons.every((button) => button.disabled || button.hidden);
  }
  const pick = () => {
    const button = buttons[select.selectedIndex];
    if (button && !button.disabled && !button.hidden) button.click();
    // The app can reject an edit or defer it until an asynchronous action finishes.
    sync();
  };
  select.addEventListener('change', pick);
  const observer = new MutationObserver(sync);
  for (const button of buttons)
    observer.observe(button, {
      subtree: true,
      characterData: true,
      childList: true,
      attributes: true,
      attributeFilter: ['disabled', 'hidden', 'aria-pressed', 'aria-current'],
    });
  element.append(select);
  sync();
  function compact(active: boolean) {
    const focused = element.ownerDocument.activeElement;
    element.toggleAttribute('data-compact-choice', active);
    select.hidden = !active;
    if (active && buttons.some((btn) => btn === focused)) select.focus();
    if (!active && focused === select) {
      const selected = buttons[select.selectedIndex];
      (selected && !selected.disabled ? selected : buttons.find((btn) => !btn.disabled && !btn.hidden))?.focus();
    }
  }
  const stop = observeContainer(element, container, ({ width }) => compact(width < below));
  return () => {
    stop();
    observer.disconnect();
    compact(false);
    select.removeEventListener('change', pick);
    select.remove();
  };
}
