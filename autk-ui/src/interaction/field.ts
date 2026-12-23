import type { Choices, Fields, HistoryMode, Values } from '../state/choices';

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

type Control = HTMLTextAreaElement | HTMLInputElement | HTMLSelectElement | HTMLFieldSetElement;

/** Synchronize an existing native field with one value, including validation and disposal. */
export function bindField<F extends Fields, K extends keyof F & string>(
  view: Choices<F>,
  key: K,
  options: {
    element: Control;
    commit?: 'input' | 'change';
    history?: HistoryMode;
    disabled?: FieldControlOptions<Values<F>>['disabled'];
    read: (event: Event) => unknown;
    write: (value: Values<F>[K]) => void;
  },
) {
  const { element, read, write, commit = 'change' } = options;
  const events = new AbortController();
  const sync = () => write(view.value[key]);
  const syncDisabled = () => {
    element.disabled =
      typeof options.disabled === 'function' ? options.disabled(view.value) : (options.disabled ?? false);
  };
  sync();
  syncDisabled();
  const off = view.onChange((next, previous) => {
    if (next[key] !== previous[key]) sync();
    syncDisabled();
  });
  element.addEventListener(
    commit,
    (event) => {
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
      if (commit === 'change' || view.value[key] !== candidate) sync();
    },
    { signal: events.signal },
  );
  if (commit === 'input') element.addEventListener('change', sync, { signal: events.signal });

  return () => {
    off();
    events.abort();
  };
}
