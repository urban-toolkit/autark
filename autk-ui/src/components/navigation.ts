import { navigationIndex } from '../interaction/keyboard';
import { bindPopover } from '../interaction/overlays';
import type { AnchorOptions } from '../interaction/position';
import { node, type LayoutChild } from '../layout/composition';
import { button, type ActionOptions } from './actions';

let groupId = 0;

/** Native disclosures. Set exclusive to keep at most one item open. */
export function accordion(
  items: readonly { title: string; content: LayoutChild; open?: boolean }[],
  options: { exclusive?: boolean } = {},
) {
  const element = document.createElement('div');
  element.className = 'autk-accordion';
  const name = 'autk-accordion-' + ++groupId;
  const sections = items.map((item) => {
    const details = document.createElement('details');
    if (options.exclusive) details.name = name;
    details.open = item.open ?? false;
    const summary = document.createElement('summary');
    summary.textContent = item.title;
    details.append(summary, node(item.content));
    element.append(details);
    return details;
  });
  return { element, sections };
}

/** The last item represents the current location. */
export function breadcrumb(items: readonly { label: string; href?: string }[], label = 'Breadcrumb') {
  const element = document.createElement('nav');
  element.className = 'autk-breadcrumb';
  element.setAttribute('aria-label', label);
  const path = document.createElement('ol');
  items.forEach((item, index) => {
    const entry = document.createElement('li');
    const link = document.createElement(item.href ? 'a' : 'span');
    if (item.href) link.setAttribute('href', item.href);
    if (index === items.length - 1) link.setAttribute('aria-current', 'page');
    link.textContent = item.label;
    entry.append(link);
    path.append(entry);
  });
  element.append(path);
  return { element };
}

export interface MenuOptions {
  label: string;
  items: readonly ActionOptions[];
}

/** A vertical command menu with roving focus. Enter and Space use native buttons. */
export function menu(options: MenuOptions) {
  const element = document.createElement('div');
  element.className = 'autk-menu';
  element.setAttribute('role', 'menu');
  element.setAttribute('aria-label', options.label);
  const actions = options.items.map((item) => button(item));
  const buttons = actions.map((action) => action.element);
  const events = new AbortController();
  function select(target: HTMLButtonElement) {
    for (const button of buttons) button.tabIndex = button === target ? 0 : -1;
  }
  for (const item of buttons) {
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    item.addEventListener('focus', () => select(item), { signal: events.signal });
    element.append(item);
  }
  const enabled = () => buttons.filter((item) => !item.disabled);
  const first = enabled()[0];
  if (first) select(first);
  else element.tabIndex = 0;
  element.addEventListener(
    'keydown',
    (event) => {
      const items = enabled();
      const index = navigationIndex(
        event.key,
        items.indexOf(event.target as HTMLButtonElement),
        items.length,
        'vertical',
      );
      if (index === undefined) return;
      event.preventDefault();
      items[index].focus();
    },
    { signal: events.signal },
  );
  function focus(last = false) {
    (enabled().at(last ? -1 : 0) ?? element).focus();
  }
  return {
    element,
    buttons,
    focus,
    dispose() {
      events.abort();
      actions.forEach((action) => action.dispose());
    },
  };
}

/** A menu button that opens with a click or either vertical arrow. */
export function dropdownButton(options: MenuOptions & AnchorOptions) {
  const element = document.createElement('div');
  element.className = 'autk-dropdown';
  const trigger = button({ label: options.label, onClick: () => popup.toggle() });
  const commands = menu({
    label: options.label,
    items: options.items.map((item) => ({
      ...item,
      onClick(event) {
        popup.setOpen(false);
        return item.onClick(event);
      },
    })),
  });
  commands.element.className += ' autk-popover';
  element.append(trigger.element, commands.element);
  const popup = bindPopover(commands.element, {
    ...options,
    anchor: trigger.element,
    topLayer: true,
    onOpenChange: (open) => {
      if (open) commands.focus();
    },
  });
  const events = new AbortController();
  trigger.element.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      popup.setOpen(true);
      commands.focus(event.key === 'ArrowUp');
    },
    { signal: events.signal },
  );
  commands.element.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab' && event.shiftKey) {
        event.preventDefault();
        popup.setOpen(false);
      }
    },
    { signal: events.signal },
  );
  commands.element.addEventListener(
    'focusout',
    (event) => {
      if (!commands.element.contains(event.relatedTarget as Node | null) && event.relatedTarget !== trigger.element)
        popup.setOpen(false);
    },
    { signal: events.signal },
  );
  return {
    element,
    trigger: trigger.element,
    menu: commands,
    ...popup,
    dispose() {
      events.abort();
      popup.dispose();
      trigger.dispose();
      commands.dispose();
    },
  };
}
