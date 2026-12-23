import '@urban-toolkit/autk-ui/styles.css';
import * as ui from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose } from '../example';
const host = document.querySelector<HTMLElement>('#app')!;
function action(label: string) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'autk-btn';
  element.textContent = label;
  return element;
}
const trigger = action('Inspector');
const closeButton = action('Close inspector');
const inspector = document.createElement('aside');
inspector.className = 'autk-drawer';
inspector.dataset.side = 'right';
inspector.setAttribute('aria-label', 'Inspector');
const more = action('About this view');
const body = ui.stack([closeButton, more]).element;
body.className += ' autk-drawer-body';
inspector.append(body);
const drawer = ui.bindDrawer({ element: inspector, trigger, closeButton, escape: true });

// Example focus
const backdrop = document.createElement('div');
backdrop.className = 'autk-modal-backdrop';
const done = action('Done');
const dialog = ui.stack([ui.stat({ label: 'Districts', value: '12' }), done]).element;
dialog.className += ' autk-modal';
dialog.setAttribute('aria-label', 'About this view');
backdrop.append(dialog);
const modal = ui.bindModal(backdrop, { dialog, closeButton: done });
more.onclick = () => modal.setOpen(true);

// End focus
const help = action('Help');
const hint = document.createElement('div');
hint.className = 'autk-popover autk-popover-body';
hint.tabIndex = -1;
hint.setAttribute('role', 'dialog');
hint.setAttribute('aria-label', 'Help');
hint.textContent = 'Open Inspector for a summary.';
const popup = ui.bindPopover(hint, { anchor: help, toggleOnClick: true, placement: 'bottom-start' });
host.style.minHeight = '16rem';
host.style.overflow = 'hidden';
host.append(ui.row([trigger, help]).element, inspector, backdrop, hint);
onExampleDispose(() => {
  for (const item of [popup, modal, drawer]) item.dispose();
});
