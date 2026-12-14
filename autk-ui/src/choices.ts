import type { Codec } from './codecs';

// The state model: an app's view settings as one immutable snapshot, typed from its fields, that the app reads,
// changes and listens to. It knows nothing of the DOM or the URL: bindUrl() keeps a URL in step with it, and
// segmented() and toggles() draw buttons for it.

/** The fields of a model, by name: each is a codec from codecs.ts. The names are the URL parameter names. */
export type Fields = Record<string, Codec<unknown>>;

/** A model's value: for each field, the type its codec reads. `Values<typeof fields>` names it in app code. */
export type Values<F extends Fields> = { readonly [K in keyof F]: ReturnType<F[K]['parse']> };

/** How a change reaches the browser history: `push` adds an entry that Back undoes; `replace` rewrites the current one. */
export type HistoryMode = 'replace' | 'push';

/** Options of a change, passed on to every listener. */
export interface ChangeOptions {
  /** How the URL records this change; overrides the binding's default for this change only. */
  history?: HistoryMode;
  /**
   * Who made the change, for listeners that react differently. `bindUrl` restores with source `'url'` (Back,
   * Forward, an edited hash), so a listener can move the camera for a restored view but not for one the app made
   * itself. Apps may use their own names, such as `'map'`.
   */
  source?: string;
}

type Listener<F extends Fields> = (next: Values<F>, previous: Values<F>, options: ChangeOptions) => void;

/** A state model made by `choices()`. */
export interface Choices<F extends Fields> {
  /** The fields it was made from. */
  readonly fields: F;
  /** The current snapshot. It is frozen: change it with `set` or `update`, never by assignment. */
  readonly value: Values<F>;
  /**
   * Change one field. The value is written and read back through its field, so the model holds what a link would
   * restore (a rounded camera, for example). A value that writes the same text as the current one changes nothing
   * and notifies no one. Throws a RangeError for a value the field cannot hold.
   */
  set<K extends keyof F>(key: K, value: NoInfer<Values<F>[K]>, options?: ChangeOptions): void;
  /** Change several fields at once: listeners see one snapshot with all of them, and the URL gets one entry. */
  update(values: Partial<Values<F>>, options?: ChangeOptions): void;
  /**
   * Set every field from URL parameters (missing ones to their defaults), as one change. `bindUrl` calls this; an
   * app can too, to open a view stored as a link.
   */
  restore(params: URLSearchParams, options?: ChangeOptions): void;
  /**
   * The value a set of URL parameters describes, without changing the model: to inspect a stored link (a saved
   * view, a figure) before or instead of showing it.
   */
  read(params: URLSearchParams): Values<F>;
  /**
   * The URL parameters of a value (default: the current one), fields at their "absent" form left out: to store or
   * share a view now, without waiting for the bound URL to be written.
   */
  params(value?: Values<F>): URLSearchParams;
  /** Whether two values are the same view: every field writes the same URL text. */
  same(a: Values<F>, b: Values<F>): boolean;
  /**
   * Call `listener(next, previous, options)` after every change, with the snapshots before and after. Compare fields
   * of the two to redraw only what changed. Returns the function that stops listening.
   */
  onChange(listener: Listener<F>): () => void;
}

/**
 * A state model for a set of fields. It starts at every field's default; bind it to the URL to start from a link.
 */
export function choices<const F extends Fields>(
  fields: F,
  { edit }: { edit?: (patch: Partial<Values<F>>, previous: Values<F>) => Partial<Values<F>> } = {},
): Choices<F> {
  const listeners = new Set<Listener<F>>();
  const notifications: Parameters<Listener<F>>[] = [];
  // What the model holds for some parameters: each value read, then written and read again, as `update` does, so a
  // value read from a link equals the one the model ends up with (rounded numbers, for example).
  function read(params: URLSearchParams) {
    return Object.fromEntries(
      Object.entries(fields).map(([key, field]) => [key, field.parse(field.format(field.parse(params.get(key))))]),
    ) as Values<F>;
  }
  let value = Object.freeze(read(new URLSearchParams()));

  function apply(patch: Partial<Values<F>>, options: ChangeOptions = {}) {
    const next = { ...value };
    let changed = false;
    for (const [key, input] of Object.entries(patch)) {
      if (!Object.hasOwn(fields, key)) throw new RangeError('Unknown field: ' + key);
      const field = fields[key];
      const text = field.format(input);
      if (text === field.format(value[key])) continue;
      Object.assign(next, { [key]: field.parse(text) });
      changed = true;
    }
    if (!changed) return;
    const previous = value;
    value = Object.freeze(next);
    notifications.push([value, previous, options]);
    if (notifications.length > 1) return; // the outer edit drains the queue
    const errors: unknown[] = [];
    try {
      for (const change of notifications) {
        for (const listener of listeners) {
          try {
            listener(...change);
          } catch (error) {
            errors.push(error);
          }
        }
      }
    } finally {
      notifications.length = 0;
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'State listeners failed');
  }

  function update(patch: Partial<Values<F>>, options?: ChangeOptions) {
    apply(edit ? edit(patch, value) : patch, options);
  }

  return {
    fields,
    get value() {
      return value;
    },
    set(key, input, options) {
      update({ [key]: input } as Partial<Values<F>>, options);
    },
    update,
    restore(params, options) {
      apply(read(params), options);
    },
    read,
    params(of = value) {
      const params = new URLSearchParams();
      for (const [key, field] of Object.entries(fields)) {
        const text = field.format(of[key]);
        if (text !== null) params.set(key, text);
      }
      return params;
    },
    same(a, b) {
      return Object.entries(fields).every(([key, field]) => field.format(a[key]) === field.format(b[key]));
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
