import { reserveReadout } from '../layout/label-width';
import { bindCompactSelection, type CompactSelectionOptions } from '../interaction/compact';
import type { Choice, ChoiceList, Codec } from '../state/codecs';
import type { Choices, Fields, HistoryMode, Values } from '../state/choices';
import {
  bindRange,
  bindSegmented,
  bindTabs,
  type TabsOptions,
  type RangeSliderOptions,
} from '../interaction/selection';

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
    element.append(button);
    return { value, button };
  });
  const dispose = bindSegmented({
    entries,
    pick,
    subscribe,
    state(value) {
      const state = read();
      const pressed = isOn(value, state);
      return { pressed, disabled: options.disabled?.(value, state), title: options.title?.(value, pressed) };
    },
  });
  return { element, dispose };
}

/**
 * One button per option of a `choice()` field, with the current one pressed; a click sets the field.
 */
export function segmented<K extends string, F extends Fields & Record<K, Choice<string>>>(
  settings: Choices<F>,
  key: K,
  options: ButtonOptions<F[K]['options'][number], Values<F>> & {
    adaptive?: boolean | Omit<CompactSelectionOptions, 'label'>;
  },
) {
  const field = settings.fields[key];
  const group = buttons(
    field.options,
    'autk-segmented',
    options,
    () => settings.value,
    (value, state) => value === state[key],
    (value) => settings.set(key, value as Values<F>[K], { history: options.history }),
    settings.onChange,
  );
  if (!options.adaptive) return group;
  const stop = bindCompactSelection(group.element, {
    label: options.label,
    ...(options.adaptive === true ? {} : options.adaptive),
  });
  return {
    element: group.element,
    dispose() {
      stop();
      group.dispose();
    },
  };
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
  const element = document.createElement('div');
  element.className = options.className ? `autk-tabs ${options.className}` : 'autk-tabs';
  const tablist = document.createElement('div');
  tablist.className = 'autk-tablist';
  element.append(tablist);

  const panels = {} as Record<Option, HTMLDivElement>;
  const dispose = bindTabs(settings, key, {
    tablist,
    label: options.label,
    history: options.history,
    tab(value) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'autk-tab';
      button.textContent = options.text(value);
      tablist.append(button);

      const panel = document.createElement('div');
      panel.className = 'autk-tab-panel';
      element.append(panel);
      panels[value] = panel;
      return { button, panel };
    },
  });
  return { element, tablist, panels, dispose };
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
  input.id = inputId;
  element.append(head, input);
  const dispose = bindRange(settings, key, { ...options, input, readout });
  reserveReadout(input, readout, options.format);
  return { element, input, readout, dispose };
}
