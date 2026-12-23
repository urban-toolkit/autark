import type { Choice, Codec } from '../state/codecs';
import type { Choices, Fields, HistoryMode, Values } from '../state/choices';
import { navigationIndex } from './keyboard';

/** Bind existing buttons to a single or multiple selection owned by the caller. */
export function bindSegmented<T extends string>(options: {
  entries: readonly { value: T; button: HTMLButtonElement }[];
  pick(value: T): void;
  state(value: T): { pressed: boolean; disabled?: boolean; title?: string };
  subscribe(sync: () => void): () => void;
}) {
  const events = new AbortController();
  for (const { value, button } of options.entries) {
    button.addEventListener('click', () => options.pick(value), { signal: events.signal });
  }
  function sync() {
    for (const { value, button } of options.entries) {
      const state = options.state(value);
      button.setAttribute('aria-pressed', String(state.pressed));
      button.disabled = state.disabled ?? false;
      if (state.title !== undefined) button.title = state.title;
    }
  }
  sync();
  const off = options.subscribe(sync);
  return () => {
    off();
    events.abort();
  };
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

/** Bind existing buttons and panels in choice order, without moving their contents. */
export interface TabBindingOptions<T extends string> extends Pick<TabsOptions<T>, 'label' | 'history'> {
  tablist: HTMLElement;
  /** Called once per choice. The button must belong to the tablist. */
  tab(value: T): { button: HTMLButtonElement; panel: HTMLElement };
}

/** Synchronize tab selection, focus navigation, and visibility. Dispose to detach listeners. */
export function bindTabs<K extends string, F extends Fields & Record<K, Choice<string>>>(
  settings: Choices<F>,
  key: K,
  options: TabBindingOptions<F[K]['options'][number]>,
) {
  const { tablist } = options;
  const prefix = `autk-tabs-${nextControlId++}`;
  const events = new AbortController();
  const entries = settings.fields[key].options.map((value) => ({ value, ...options.tab(value) }));
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-label', options.label);
  entries.forEach(({ value, button, panel }, idx) => {
    button.id ||= `${prefix}-tab-${idx}`;
    panel.id ||= `${prefix}-panel-${idx}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    button.addEventListener('click', () => settings.set(key, value as Values<F>[K], { history: options.history }), {
      signal: events.signal,
    });
  });

  tablist.addEventListener(
    'keydown',
    (event: KeyboardEvent) => {
      const currentIdx = entries.findIndex((entry) => entry.value === settings.value[key]);
      if (currentIdx < 0) return;
      const nextIdx = navigationIndex(event.key, currentIdx, entries.length);
      if (nextIdx === undefined) return;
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
  return () => {
    off();
    events.abort();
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

export interface RangeBindingOptions extends Omit<RangeSliderOptions, 'className'> {
  input: HTMLInputElement;
  readout?: HTMLElement;
}

/** Use the same slider behavior with an app-owned input and optional separate readout. */
export function bindRange<K extends string, F extends Fields & Record<K, Codec<number>>>(
  settings: Choices<F>,
  key: K,
  options: RangeBindingOptions,
) {
  const { input, readout } = options;
  input.type = 'range';
  input.setAttribute('aria-label', options.label);
  input.min = String(options.min);
  input.max = String(options.max);
  input.step = String(options.step ?? 1);
  const format = options.format ?? ((v: number) => String(v));
  const events = new AbortController();
  input.addEventListener(
    options.commit ?? 'input',
    () => {
      if (input.disabled) return;
      const numeric = Number(input.value);
      if (Number.isFinite(numeric)) {
        settings.set(key, numeric as Values<F>[K], { history: options.history });
        // An edit hook can clamp the value without emitting a change.
        if (Number(input.value) !== settings.value[key]) sync();
      }
    },
    { signal: events.signal },
  );

  function sync() {
    const value = settings.value[key] as number;
    input.value = String(value);
    if (readout) readout.textContent = format(value);
  }

  sync();
  const off = settings.onChange(sync);
  return () => {
    off();
    events.abort();
  };
}
