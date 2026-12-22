import { bindOverflow } from './overflow';
import { collapse } from './responsive';

/** Layouts keep the supplied nodes and leave their lifetimes to the caller. */
export type LayoutChild = HTMLElement | { element: HTMLElement };

export function node(child: LayoutChild) {
  return 'element' in child ? child.element : child;
}

function container(tag: string, className: string, children: readonly LayoutChild[]) {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children.map(node));
  return element;
}

/** A wrapping row. Fill lets controls share spare space and match heights. */
export function row(
  children: readonly LayoutChild[],
  options: { align?: 'start' | 'between' | 'fill'; collapseBelow?: number } = {},
) {
  const element = container('div', 'autk-row', children);
  if (options.align) element.setAttribute('data-align', options.align);
  return { element, dispose: collapse(element, options.collapseBelow) };
}

/** A vertical group with optional explicit grid tracks. */
export function stack(children: readonly LayoutChild[], options: { sizes?: readonly string[] } = {}) {
  if (options.sizes && options.sizes.length !== children.length) {
    throw new RangeError('Expected one track size per child');
  }
  const element = container('div', 'autk-stack', children);
  if (options.sizes) {
    element.style.gridTemplateRows = options.sizes.join(' ');
    element.setAttribute('data-sized', 'true');
  }
  return { element };
}

/** A labeled group using native tab order and shared bar styling. */
export function toolbar(options: {
  label: string;
  items: readonly (LayoutChild | { control: LayoutChild; priority?: number })[];
  overflow?: 'wrap' | 'auto';
  overflowLabel?: string;
}) {
  const items = options.items.map((item) =>
    'tagName' in item || 'element' in item
      ? { element: node(item) }
      : { element: node(item.control), priority: item.priority },
  );
  const { element } = row(items);
  element.className += ' autk-bar';
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label);
  const dispose =
    options.overflow === 'auto' ? bindOverflow(element, { items, label: options.overflowLabel }) : () => {};
  return { element, dispose };
}

/** A titled group with an optional action next to the heading. */
export function section(options: {
  title: string;
  content: LayoutChild;
  action?: LayoutChild;
  headingLevel?: 2 | 3 | 4 | 5 | 6;
}) {
  const title = document.createElement(('h' + (options.headingLevel ?? 3)) as 'h2' | 'h3' | 'h4' | 'h5' | 'h6');
  title.className = 'autk-section-title';
  title.textContent = options.title;
  const heading = options.action ? row([title, options.action], { align: 'between' }) : title;
  const element = container('section', 'autk-section', [heading, options.content]);
  return { element, title };
}

/** A uniform grid of existing elements. Use gridLayout for named regions and interactive tracks. */
export function grid(options: {
  children: readonly LayoutChild[];
  columns: number | readonly string[];
  collapseBelow?: number;
}) {
  const { columns } = options;
  if (typeof columns === 'number' ? !Number.isInteger(columns) || columns < 1 : !columns.length)
    throw new RangeError('Expected at least one column');
  const tracks = typeof columns === 'number' ? 'repeat(' + columns + ', minmax(0, 1fr))' : columns.join(' ');
  const element = container('div', 'autk-cell-grid', options.children);
  element.style.setProperty('--autk-grid-columns', tracks);
  return { element, dispose: collapse(element, options.collapseBelow) };
}

/** Two panes that stack when their own container becomes narrow. */
export function split(options: {
  children: readonly [LayoutChild, LayoutChild];
  ratio?: readonly [number, number];
  collapseBelow?: number;
}) {
  const ratio = options.ratio ?? [1, 1];
  if (ratio.some((n) => !Number.isFinite(n) || n <= 0)) throw new RangeError('Expected positive pane ratios');
  const layout = grid({ ...options, columns: ratio.map((n) => 'minmax(0, ' + n + 'fr)') });
  layout.element.classList.add('autk-split');
  return layout;
}

/** A compact row with independently accessible controls and a trailing readout. */
export function controlRow(options: {
  leading: LayoutChild;
  content: LayoutChild;
  value?: LayoutChild;
  trailing?: LayoutChild;
}) {
  const children = [options.leading, options.content];
  if (options.value) children.push(options.value);
  if (options.trailing) children.push(options.trailing);
  const element = container('div', 'autk-control-row', children);
  if (options.value) element.setAttribute('data-value', 'true');
  if (options.trailing) element.setAttribute('data-trailing', 'true');
  return { element };
}

let fieldId = 0;

/** Associate help and validation text with an existing native form control. */
export function field(options: {
  label: string;
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
  help?: string;
}) {
  const { input } = options;
  input.id ||= `autk-field-${++fieldId}`;
  const label = document.createElement('label');
  label.htmlFor = input.id;
  label.textContent = options.label;
  const help = document.createElement('span');
  help.className = 'autk-note';
  help.textContent = options.help ?? '';
  help.id = input.id + '-help';
  const error = document.createElement('span');
  error.className = 'autk-note';
  error.setAttribute('data-tone', 'error');
  error.setAttribute('role', 'status');
  error.id = input.id + '-error';
  const refs = [input.getAttribute('aria-describedby'), options.help && help.id, error.id];
  input.setAttribute('aria-describedby', refs.filter(Boolean).join(' '));
  const element = container('div', 'autk-field', [label, input, help, error]);
  return {
    element,
    input,
    setError(message: string) {
      error.textContent = message;
      input.setAttribute('aria-invalid', String(Boolean(message)));
    },
  };
}

/** A native group with a visible legend and shared field spacing. */
export function fieldGroup(options: { label: string; fields: readonly LayoutChild[] }) {
  const element = document.createElement('fieldset');
  element.className = 'autk-fieldset';
  const legend = document.createElement('legend');
  legend.textContent = options.label;
  element.append(legend, ...options.fields.map(node));
  return { element, legend };
}
