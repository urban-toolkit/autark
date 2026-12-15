import type { Choices, Fields, HistoryMode, Values } from './choices';
import type { Choice, ChoiceList, Codec, Interval } from './codecs';

export interface FieldControlOptions<State> {
  label: string;
  className?: string;
  disabled?: boolean | ((state: State) => boolean);
  title?: string;
  history?: HistoryMode;
}

export interface EditableControlOptions<State> extends FieldControlOptions<State> {
  /** How to commit valid edits. Text, number, and date inputs default to change. */
  commit?: 'input' | 'change';
}

type Control = HTMLInputElement | HTMLSelectElement | HTMLFieldSetElement;

function decorate(element: HTMLElement, options: { label: string; className?: string; title?: string }) {
  element.setAttribute('aria-label', options.label);
  if (options.className) element.className += ' ' + options.className;
  if (options.title) element.title = options.title;
}

function bind<K extends string, F extends Fields>(
  view: Choices<F>,
  key: K,
  element: Control,
  options: FieldControlOptions<Values<F>>,
  commit: 'input' | 'change',
  read: (event: Event) => unknown,
  write: (value: Values<F>[K]) => void,
) {
  const events = new AbortController();
  const sync = () => write(view.value[key]);
  const syncDisabled = () => {
    element.disabled = typeof options.disabled === 'function' ? options.disabled(view.value) : options.disabled ?? false;
  };
  sync();
  syncDisabled();
  const off = view.onChange((next, previous) => {
    if (next[key] !== previous[key]) sync();
    syncDisabled();
  });
  element.addEventListener(commit, (event) => {
    if (element.disabled) return;
    const candidate = read(event);
    try {
      if (candidate === undefined) throw new RangeError('Incomplete input');
      view.fields[key].format(candidate);
    } catch (error) {
      if (!(error instanceof RangeError || error instanceof TypeError)) throw error;
      if (commit === 'change') sync();
      return;
    }
    view.set(key, candidate as Values<F>[K], { history: options.history });
    if (commit === 'change') sync();
  }, { signal: events.signal });
  if (commit === 'input') element.addEventListener('change', sync, { signal: events.signal });

  return () => {
    off();
    events.abort();
  };
}

export function checkbox<K extends string, F extends Fields & Record<K, Codec<boolean>>>(
  view: Choices<F>, key: K, options: FieldControlOptions<Values<F>>,
) {
  const element = document.createElement('label');
  element.className = 'autk-checkbox';
  if (options.className) element.className += ' ' + options.className;
  const input = document.createElement('input');
  input.type = 'checkbox';
  if (options.title) input.title = options.title;
  element.append(input, options.label);
  const dispose = bind(view, key, input, options, 'change', () => input.checked, (value) => { input.checked = value; });
  return { element, input, dispose };
}

export interface SelectOptions<T extends string, State> extends FieldControlOptions<State> {
  text?: (value: T) => string;
}

function choiceSelect<T extends string>(values: readonly T[], options: Pick<SelectOptions<T, never>, 'label' | 'className' | 'title' | 'text'>, multiple: boolean) {
  const element = document.createElement('select');
  element.className = 'autk-select';
  element.multiple = multiple;
  decorate(element, options);
  for (const value of values) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = options.text?.(value) ?? value;
    element.append(option);
  }
  return element;
}

export function select<K extends string, F extends Fields & Record<K, Choice<string>>>(
  view: Choices<F>, key: K, options: SelectOptions<F[K]['options'][number], Values<F>>,
) {
  const element = choiceSelect(view.fields[key].options, options, false);
  const dispose = bind(view, key, element, options, 'change', () => element.value, (value) => { element.value = value; });
  return { element, dispose };
}

export function multiSelect<K extends string, F extends Fields & Record<K, ChoiceList<string>>>(
  view: Choices<F>, key: K, options: SelectOptions<F[K]['options'][number], Values<F>> & { minimum?: number },
) {
  const field = view.fields[key];
  const fieldMinimum = field.minimum ?? 0;
  const minimum = options.minimum ?? fieldMinimum;
  if (!Number.isSafeInteger(minimum) || minimum < fieldMinimum || minimum > field.options.length) {
    throw new RangeError('Invalid minimum');
  }
  const element = choiceSelect(field.options, options, true);
  const dispose = bind(view, key, element, options, 'change', () => {
    const picked = new Set(Array.from(element.selectedOptions, (option) => option.value));
    if (picked.size < minimum) return undefined;
    const current = view.value[key] as readonly string[];
    const retained = current.filter((value) => picked.delete(value));
    return [...retained, ...picked];
  }, (values) => {
    for (const option of element.options) option.selected = values.includes(option.value);
  });
  return { element, dispose };
}

export interface NumberInputOptions<State> extends EditableControlOptions<State> {
  min?: number;
  max?: number;
  step?: number | 'any';
}

function numericLimits(input: HTMLInputElement, options: { min?: number; max?: number; step?: number | 'any' }) {
  if (options.min !== undefined) input.min = String(options.min);
  if (options.max !== undefined) input.max = String(options.max);
  if (options.step !== undefined) input.step = String(options.step);
}

function editableInput<K extends string, F extends Fields>(
  view: Choices<F>,
  key: K,
  type: string,
  options: EditableControlOptions<Values<F>>,
  configure: (input: HTMLInputElement) => void,
  read: (input: HTMLInputElement) => unknown,
) {
  const input = document.createElement('input');
  input.type = type;
  input.className = 'autk-input';
  decorate(input, options);
  configure(input);
  const dispose = bind(view, key, input, options, options.commit ?? 'change', () => {
    if (!input.validity.valid) return undefined;
    return read(input);
  }, (value) => {
    const next = String(value ?? '');
    if (input.value !== next) input.value = next;
  });
  return { element: input, input, dispose };
}

export function numberInput<K extends string, F extends Fields & Record<K, Codec<number | null>>>(
  view: Choices<F>, key: K, options: NumberInputOptions<Values<F>>,
) {
  return editableInput(view, key, 'number', options,
    (input) => numericLimits(input, { ...options, step: options.step ?? 'any' }),
    (input) => input.value === '' ? null : input.valueAsNumber);
}

export function textInput<K extends string, F extends Fields & Record<K, Codec<string>>>(
  view: Choices<F>, key: K, options: EditableControlOptions<Values<F>> & { maxLength?: number },
) {
  return editableInput(view, key, 'text', options, (input) => {
    if (options.maxLength !== undefined) input.maxLength = options.maxLength;
  }, (input) => input.value);
}

export function dateInput<K extends string, F extends Fields & Record<K, Codec<string>>>(
  view: Choices<F>, key: K, options: EditableControlOptions<Values<F>> & { min?: string; max?: string },
) {
  return editableInput(view, key, 'date', options, (input) => {
    if (options.min !== undefined) input.min = options.min;
    if (options.max !== undefined) input.max = options.max;
  }, (input) => input.value === '' ? undefined : input.value);
}

export interface RangeIntervalOptions<State> extends EditableControlOptions<State> {
  min: number;
  max: number;
  step?: number | 'any';
  format?: (value: number) => string;
}

export function rangeInterval<K extends string, F extends Fields & Record<K, Codec<Interval>>>(
  view: Choices<F>, key: K, options: RangeIntervalOptions<Values<F>>,
) {
  const element = document.createElement('fieldset');
  element.className = 'autk-interval';
  decorate(element, options);
  const legend = document.createElement('legend');
  legend.textContent = options.label;
  const slider = (label: string) => {
    const input = document.createElement('input');
    input.type = 'range';
    input.setAttribute('aria-label', options.label + ' ' + label);
    numericLimits(input, options);
    return input;
  };
  const lower = slider('minimum');
  const upper = slider('maximum');
  const readout = document.createElement('span');
  element.append(legend, lower, upper, readout);
  const format = options.format ?? String;
  const dispose = bind(view, key, element, options, options.commit ?? 'input', (event) => {
    const [low, high] = view.value[key] as Interval;
    const next = event.target === lower ? Math.min(lower.valueAsNumber, high) : Math.max(upper.valueAsNumber, low);
    // A thumb cannot cross the other endpoint.
    if (event.target === lower) lower.valueAsNumber = next;
    else if (event.target === upper) upper.valueAsNumber = next;
    else return undefined;
    return event.target === lower ? [next, high] : [low, next];
  }, ([low, high]) => {
    lower.valueAsNumber = low;
    upper.valueAsNumber = high;
    lower.setAttribute('aria-valuetext', format(low));
    upper.setAttribute('aria-valuetext', format(high));
    readout.textContent = format(low) + ' – ' + format(high);
  });
  return { element, lower, upper, readout, dispose };
}
