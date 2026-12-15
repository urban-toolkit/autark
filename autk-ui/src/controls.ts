import type { Choice, ChoiceList, Codec } from './codecs';
import type { Choices, Fields, HistoryMode, Values } from './choices';

// DOM controls bound to a `choices()` state model. Controls keep native elements mounted on state changes so keyboard
// focus is never lost, and return `{ element, ..., dispose() }` for clean teardown.

/** Options of `segmented` and `toggles`. */
export interface ButtonOptions<T extends string, State> {
  /** The group's accessible name, read by screen readers (`aria-label`). */
  label: string;
  /** A button's text, for each option. */
  text(value: T): string;
  /** An additional class for the group's element. */
  className?: string;
  /** A button's tooltip, which may depend on whether it is pressed. */
  title?(value: T, on: boolean): string;
  /** Whether a button is disabled, given the whole model value; evaluated after every change. */
  disabled?(value: T, state: State): boolean;
  /** How the URL records a click (default: the binding's default). `push` makes each click a step Back undoes. */
  history?: HistoryMode;
  /** Render numbered step badges (`1`, `2`, `3`, …) before each option label (useful for multi-scale workflows). */
  numbered?: boolean;
}

function buttons<T extends string, State>(
  values: readonly T[],
  defaultClass: string,
  options: ButtonOptions<T, State>,
  read: () => State,
  isOn: (value: T, state: State) => boolean,
  pick: (value: T) => void,
  subscribe: (sync: () => void) => () => void,
) {
  const element = document.createElement('div');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', options.label);
  element.className = options.className ? `${defaultClass} ${options.className}` : defaultClass;
  const events = new AbortController();
  const entries = values.map((value, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    if (options.numbered) {
      const badge = document.createElement('span');
      badge.className = 'autk-step-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = String(index + 1);
      const label = document.createElement('span');
      label.textContent = options.text(value);
      button.append(badge, label);
    } else {
      button.textContent = options.text(value);
    }
    button.addEventListener('click', () => pick(value), { signal: events.signal });
    element.append(button);
    return { value, button };
  });
  function sync() {
    const state = read();
    for (const { value, button } of entries) {
      const on = isOn(value, state);
      button.setAttribute('aria-pressed', String(on));
      button.disabled = options.disabled?.(value, state) ?? false;
      if (options.title) button.title = options.title(value, on);
    }
  }
  sync();
  const off = subscribe(sync);
  return {
    element,
    dispose() {
      off();
      events.abort();
    },
  };
}

/**
 * One button per option of a `choice()` field, with the current one pressed; a click sets the field.
 */
export function segmented<K extends string, F extends Fields & Record<K, Choice<string>>>(
  settings: Choices<F>,
  key: K,
  options: ButtonOptions<F[K]['options'][number], Values<F>>,
) {
  const field = settings.fields[key];
  return buttons(
    field.options,
    'autk-segmented',
    options,
    () => settings.value,
    (value, state) => value === state[key],
    (value) => settings.set(key, value as Values<F>[K], { history: options.history }),
    settings.onChange,
  );
}

/**
 * One button per option of a `list()` field, pressed when the option is in the list; a click adds or removes it.
 */
export function toggles<K extends string, F extends Fields & Record<K, ChoiceList<string>>>(
  settings: Choices<F>,
  key: K,
  options: ButtonOptions<F[K]['options'][number], Values<F>> & { minimum?: number },
) {
  const field = settings.fields[key];
  const fieldMinimum = field.minimum ?? 0;
  const minimum = options.minimum ?? fieldMinimum;
  if (!Number.isSafeInteger(minimum) || minimum < fieldMinimum || minimum > field.options.length) {
    throw new RangeError('Invalid minimum');
  }
  const selected = (state: Values<F>) => state[key] as readonly F[K]['options'][number][];
  function pick(value: F[K]['options'][number]) {
    const current = selected(settings.value);
    const next = current.includes(value) ? current.filter((item) => item !== value) : [...current, value];
    settings.set(key, next as Values<F>[K], { history: options.history });
  }
  return buttons(
    field.options,
    'autk-toggles',
    {
      ...options,
      disabled(value, state) {
        const current = selected(state);
        return (current.length <= minimum && current.includes(value)) || Boolean(options.disabled?.(value, state));
      },
    },
    () => settings.value,
    (value, state) => selected(state).includes(value),
    pick,
    settings.onChange,
  );
}

let nextControlId = 1;

/** Options of `tabs()`. */
export interface TabsOptions<T extends string> {
  /** Accessible name of the tablist (`aria-label`). */
  label: string;
  /** Visible label for each tab. */
  text(value: T): string;
  /** Optional class added to the outer container. */
  className?: string;
  /** How the URL records a tab change (default: binding's default). */
  history?: HistoryMode;
}

/**
 * Accessible `role="tablist"` bound to a `choice()` field, with ArrowLeft/ArrowRight/Home/End keyboard navigation
 * and one slot element per tab (`panels[option]`).
 */
export function tabs<K extends string, F extends Fields & Record<K, Choice<string>>>(
  settings: Choices<F>,
  key: K,
  options: TabsOptions<F[K]['options'][number]>,
) {
  type Option = F[K]['options'][number];
  const field = settings.fields[key];
  const prefix = `autk-tabs-${nextControlId++}`;
  const element = document.createElement('div');
  element.className = options.className ? `autk-tabs ${options.className}` : 'autk-tabs';

  const tablist = document.createElement('div');
  tablist.className = 'autk-tablist';
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', options.label);
  element.append(tablist);

  const panels = {} as Record<Option, HTMLDivElement>;
  const events = new AbortController();
  const entries = field.options.map((value, idx) => {
    const tabId = `${prefix}-tab-${idx}`;
    const panelId = `${prefix}-panel-${idx}`;

    const button = document.createElement('button');
    button.type = 'button';
    button.id = tabId;
    button.className = 'autk-tab';
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panelId);
    button.textContent = options.text(value);
    button.addEventListener(
      'click',
      () => settings.set(key, value as Values<F>[K], { history: options.history }),
      { signal: events.signal },
    );
    tablist.append(button);

    const panel = document.createElement('div');
    panel.id = panelId;
    panel.className = 'autk-tab-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tabId);
    element.append(panel);
    panels[value as Option] = panel;

    return { value: value as Option, button, panel };
  });

  tablist.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      const currentIdx = entries.findIndex((entry) => entry.value === settings.value[key]);
      if (currentIdx < 0) return;
      let nextIdx: number;
      if (event.key === 'ArrowRight') nextIdx = (currentIdx + 1) % entries.length;
      else if (event.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + entries.length) % entries.length;
      else if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = entries.length - 1;
      else return;
      event.preventDefault();
      const target = entries[nextIdx];
      settings.set(key, target.value as Values<F>[K], { history: options.history });
      target.button.focus?.();
    },
    { signal: events.signal },
  );

  function sync() {
    const active = settings.value[key];
    for (const { value, button, panel } of entries) {
      const selected = value === active;
      button.setAttribute('aria-selected', String(selected));
      button.setAttribute('tabindex', selected ? '0' : '-1');
      panel.hidden = !selected;
    }
  }

  sync();
  const off = settings.onChange(sync);
  return {
    element,
    tablist,
    panels,
    dispose() {
      off();
      events.abort();
    },
  };
}

/** Options of `rangeSlider()`. */
export interface RangeSliderOptions {
  /** Visible caption label. */
  label: string;
  min: number;
  max: number;
  step?: number;
  /** Formats the numeric value for the `tabular-nums` readout (default: `String(v)`). */
  format?(value: number): string;
  /** Optional class added to the wrapper. */
  className?: string;
  /** Commit while dragging (default) or when the slider is released. */
  commit?: 'input' | 'change';
  /** How the URL records slider input (default: binding's default, usually `'replace'`). */
  history?: HistoryMode;
}

/**
 * Range slider with a `tabular-nums` readout bound to a numeric `choices()` field.
 */
export function rangeSlider<K extends string, F extends Fields & Record<K, Codec<number>>>(
  settings: Choices<F>,
  key: K,
  options: RangeSliderOptions,
) {
  const inputId = `autk-range-${nextControlId++}`;
  const element = document.createElement('div');
  element.className = options.className ? `autk-range ${options.className}` : 'autk-range';

  const head = document.createElement('div');
  head.className = 'autk-range-head';
  const label = document.createElement('label');
  label.setAttribute('for', inputId);
  label.textContent = options.label;
  const readout = document.createElement('span');
  readout.className = 'autk-range-value';
  head.append(label, readout);

  const input = document.createElement('input');
  input.type = 'range';
  input.id = inputId;
  input.min = String(options.min);
  input.max = String(options.max);
  if (options.step !== undefined) input.step = String(options.step);
  element.append(head, input);

  const format = options.format ?? ((v: number) => String(v));
  const events = new AbortController();
  input.addEventListener(
    options.commit ?? 'input',
    () => {
      const numeric = Number(input.value);
      if (Number.isFinite(numeric)) {
        settings.set(key, numeric as Values<F>[K], { history: options.history });
      }
    },
    { signal: events.signal },
  );

  function sync() {
    const value = settings.value[key] as number;
    input.value = String(value);
    readout.textContent = format(value);
  }

  sync();
  const off = settings.onChange(sync);
  return {
    element,
    input,
    readout,
    dispose() {
      off();
      events.abort();
    },
  };
}
