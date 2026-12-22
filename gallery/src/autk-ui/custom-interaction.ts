import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
const host = document.querySelector<HTMLElement>('#app')!;
const trigger = ui.button({ label: 'Select a scale', onClick: open });
const picker = document.createElement('div');
picker.className = 'autk-popover autk-popover-body';
picker.setAttribute('role', 'dialog');
picker.setAttribute('aria-label', 'Scale');
picker.hidden = true;
trigger.element.setAttribute('aria-haspopup', 'dialog');
trigger.element.setAttribute('aria-expanded', 'false');
const options = ['Block', 'District'].map(label => ui.button({
  label, onClick() { trigger.element.textContent = label; close(); },
}));
const buttons = options.map(option => option.element);
picker.append(...buttons);
picker.onkeydown = event => {
  const current = buttons.indexOf(event.target as HTMLButtonElement);
  const next = ui.navigationIndex(event.key, current, buttons.length, 'vertical');
  if (next === undefined) return;
  event.preventDefault();
  buttons[next].focus();
};
let close = () => {};
// Example focus
function open() {
  if (!picker.hidden) return close();
  picker.hidden = false;
  trigger.element.setAttribute('aria-expanded', 'true');
  const stop = ui.bindPosition(picker, trigger.element, { placement: 'bottom-start' });
  const restore = ui.trapFocus(picker);
  const off = ui.bindDismissal(picker, { anchor: trigger.element, dismiss: () => close() });
  close = () => {
    off();
    stop();
    restore();
    picker.hidden = true;
    trigger.element.setAttribute('aria-expanded', 'false');
  };
}
// End focus
// A one-time position is useful for a static annotation.
const note = document.createElement('span');
note.className = 'autk-note';
note.style.position = 'absolute';
note.textContent = 'Pick one';
host.style.minHeight = '13rem';
host.append(trigger.element, note, picker);
ui.positionAnchored(note, trigger.element, { placement: 'right-start' });
onExampleDispose(() => {
  close();
  for (const control of [trigger, ...options]) control.dispose();
});
