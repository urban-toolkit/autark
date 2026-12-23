export interface ActionOptions {
  label: string;
  onClick: (event: MouseEvent) => void | Promise<void>;
  className?: string;
  disabled?: boolean;
  title?: string;
  variant?: 'default' | 'primary';
}

const icons = { home: '⌂', help: '?', plus: '+', minus: '−', share: '↗' };

export interface IconButtonOptions extends ActionOptions {
  /** A built-in icon name, a glyph, or app-supplied markup. */
  icon: string | Node;
}

function action(options: ActionOptions, icon?: IconButtonOptions['icon']) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'autk-btn';
  if (options.className) element.className += ' ' + options.className;
  if (options.variant === 'primary') element.classList.add('autk-btn-primary');
  element.disabled = options.disabled ?? false;
  if (options.title) element.title = options.title;
  if (icon === undefined) {
    element.textContent = options.label;
  } else {
    element.setAttribute('aria-label', options.label);
    const graphic = document.createElement('span');
    graphic.setAttribute('aria-hidden', 'true');
    graphic.append(typeof icon === 'string' && Object.hasOwn(icons, icon) ? icons[icon as keyof typeof icons] : icon);
    element.append(graphic);
  }
  const events = new AbortController();
  element.addEventListener('click', options.onClick, { signal: events.signal });
  return { element, dispose: () => events.abort() };
}

/** Run an app action using a native button. */
export function button(options: ActionOptions) {
  return action(options);
}

export interface RowActionOptions extends ActionOptions {
  /** Short trailing value, such as a count, timestamp, or score. */
  detail: string;
}

/** A full-width action with a label and independently updatable detail. */
export function rowAction(options: RowActionOptions) {
  const control = button({
    ...options,
    label: '',
    className: options.className ? `autk-row-action ${options.className}` : 'autk-row-action',
  });
  const label = document.createElement('span');
  label.textContent = options.label;
  const detail = document.createElement('span');
  detail.className = 'autk-note';
  detail.textContent = options.detail;
  control.element.append(label, detail);
  return { ...control, label, detail };
}

/** Run an app action using a labeled icon button. */
export function iconButton(options: IconButtonOptions) {
  return action(options, options.icon);
}

/** Group related actions without binding them to a view field. */
export function buttonGroup(options: { label: string; buttons: readonly (ActionOptions | IconButtonOptions)[]; className?: string }) {
  const element = document.createElement('div');
  element.className = 'autk-button-group';
  if (options.className) element.className += ' ' + options.className;
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label);
  const buttons = options.buttons.map((item) => 'icon' in item ? iconButton(item) : button(item));
  element.append(...buttons.map((item) => item.element));
  return {
    element,
    buttons,
    dispose() {
      for (const item of buttons) item.dispose();
    },
  };
}
