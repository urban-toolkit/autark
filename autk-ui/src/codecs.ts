// Fields: how one value of an app's state is written to a URL parameter and read back. Pass them to `choices()`.
//
//   const settings = choices({
//     mode:  choice(['3d', '2d'], '3d'),                    // one of a fixed set of strings
//     split: flag(),                                        // a boolean
//     frame: integer({ min: 0, fallback: null }),           // an integer, or null when absent
//     layer: list(choice(['depth', 'speed'], 'depth')),     // several choices, in order
//     cam:   numbers(3, { digits: [5, 5, 2] }),             // a fixed-length tuple of numbers, rounded when written
//   });
//
// Reading never throws: missing or malformed text gives the field's default, so an old or hand-edited link still
// opens. Writing throws a RangeError for a value the field cannot hold, since that is a bug in the app.

/**
 * How a field reads and writes its URL parameter. Every field function in this module returns one, and `custom()`
 * makes your own.
 *
 * - `parse(raw)` receives the parameter's text, or null when the URL lacks it, and must always return a valid value
 *   (the default for missing or malformed text). `parse(null)` is the field's default.
 * - `format(value)` returns the text to write, or null to leave the parameter out of the URL.
 *
 * Two values with the same formatted text are the same value: `choices()` reports no change between them. So
 * `parse(format(v))` should give back `v`, or what the app should hold instead of `v` (such as a rounded number).
 */
export interface Codec<T> {
  parse(raw: string | null): T;
  format(value: T): string | null;
}

/**
 * A field with an app-defined text form, for values the built-in fields don't cover, such as a scenario written as
 * `coastal.2080.escr`.
 */
export function custom<T>(parse: Codec<T>['parse'], format: Codec<T>['format']): Codec<T> {
  return { parse, format };
}

/** A `choice()` field: a codec that also lists its options, which `segmented()` turns into buttons. */
export interface Choice<T extends string> extends Codec<T> {
  readonly options: readonly T[];
}

/**
 * One of a fixed set of strings, such as a map mode. Unknown or missing text gives `fallback`. TypeScript infers the
 * union of the options, so `settings.set('mode', '4d')` is a compile error.
 *
 * @param options The allowed values, in the order buttons show them.
 * @param fallback The value for a missing or unknown parameter; must be one of `options`.
 */
export function choice<const T extends string>(options: readonly T[], fallback: NoInfer<T>): Choice<T> {
  const allowed = Object.freeze([...options]);
  function format(value: T) {
    if (!allowed.includes(value)) throw new RangeError('Unknown choice: ' + value);
    return value;
  }
  format(fallback);
  return { options: allowed, parse: (raw) => allowed.find((value) => value === raw) ?? fallback, format };
}

/** A boolean: written as `1` when true, and left out of the URL when false. Any other text reads as false. */
export function flag(): Codec<boolean> {
  return custom(
    (raw) => raw === '1',
    (value) => {
      if (typeof value !== 'boolean') throw new TypeError('Expected a boolean');
      return value ? '1' : null;
    },
  );
}

/**
 * A field that may be absent: a missing parameter reads as null, and null is written by leaving the parameter out.
 * Text that is present is read by the wrapped field, so malformed text gives that field's default, not null. Wrap
 * fields whose values never format to null.
 */
export function optional<T>(codec: Codec<T>): Codec<T | null> {
  return custom(
    (raw) => (raw === null ? null : codec.parse(raw)),
    (value) => (value === null ? null : codec.format(value)),
  );
}

type IntegerOptions = { min?: number; max?: number };

/**
 * A safe integer between `min` and `max` inclusive. Missing, malformed (`1.5`, `1e3`) or out-of-range text gives
 * `fallback`. With `fallback: null` the field is optional: null is written by leaving the parameter out.
 */
export function integer<F extends number | null>({
  min = -Infinity,
  max = Infinity,
  fallback,
}: IntegerOptions & { fallback: F }): Codec<F extends null ? number | null : number> {
  if (Number.isNaN(min) || Number.isNaN(max) || Math.ceil(min) > Math.floor(max)) {
    throw new RangeError('Invalid integer range');
  }
  const valid = (n: number) => Number.isSafeInteger(n) && n >= min && n <= max;
  if (fallback !== null && !valid(fallback)) throw new RangeError('Default is outside the integer range');
  return custom(
    (raw) => {
      if (raw === null || !/^[+-]?\d+$/.test(raw)) return fallback;
      const value = Number(raw);
      return valid(value) ? value : fallback;
    },
    (value) => {
      if (value === null && fallback === null) return null;
      if (value === null || !valid(value)) throw new RangeError('Expected an integer in range');
      return String(value);
    },
  ) as Codec<F extends null ? number | null : number>;
}

/**
 * A fixed number of finite numbers, comma-separated, such as a point or a camera. Missing text, the wrong count, a
 * non-number, or values `valid` rejects all read as null, so the field's value is `readonly number[] | null`.
 */
export function numbers(
  count: number,
  {
    valid,
    digits,
  }: {
    valid?: (values: readonly number[]) => boolean;
    digits?: number | readonly number[];
  } = {},
): Codec<readonly number[] | null> {
  if (!Number.isSafeInteger(count) || count <= 0) throw new RangeError('Expected a positive tuple length');
  const places = typeof digits === 'number' ? Array<number>(count).fill(digits) : digits;
  if (places && (places.length !== count || places.some((d) => !Number.isInteger(d) || d < 0 || d > 100))) {
    throw new RangeError('Expected one digit count, or one per value, from 0 to 100');
  }
  const accepts = (values: readonly number[]) =>
    values.length === count && values.every(Number.isFinite) && (!valid || valid(values));
  const round = (values: readonly number[]) =>
    places ? values.map((v, i) => Number(v.toFixed(places[i])) || 0) : values;
  return custom(
    (raw) => {
      const parts = raw?.split(',');
      if (parts?.length !== count || parts.some((part) => part.trim() === '')) return null;
      const values = parts.map(Number);
      const rounded = round(values);
      return accepts(values) && accepts(rounded) ? Object.freeze(rounded) : null;
    },
    (values) => {
      if (values === null) return null;
      if (!accepts(values)) throw new RangeError('Invalid numeric tuple');
      // Number(toFixed) drops trailing zeros and turns -0 into 0, so equal values always write the same text.
      const rounded = round(values);
      if (!accepts(rounded)) throw new RangeError('Rounded numeric tuple is invalid');
      return rounded.join(',');
    },
  );
}

/**
 * Leave a field out of the URL while it has its default (what an absent parameter reads as). Links stay short, and a
 * link made before the field was added already means its default. The wrapped field keeps its other properties, so
 * `segmented()` and `toggles()` still accept a wrapped choice or list.
 */
export function omitDefault<C extends Codec<any>>(codec: C): C {
  const fallback = codec.format(codec.parse(null));
  return {
    ...codec,
    format: (value: ReturnType<C['parse']>) => {
      const text = codec.format(value);
      return text === fallback ? null : text;
    },
  };
}

/** A `list()` field: a codec that also lists its options, which `toggles()` turns into buttons. */
export interface ChoiceList<T extends string> extends Codec<readonly T[]> {
  readonly minimum?: number;
  readonly options: readonly T[];
}

/**
 * Several distinct choices, in the order given, such as map layers drawn bottom to top. Written comma-separated.
 * A missing parameter, an unknown choice or a repeated one gives `fallback`; an empty parameter (`?layer=`) is an
 * explicitly empty list when the minimum is zero.
 */
export function list<T extends string>(
  item: Choice<T>,
  fallback: readonly NoInfer<T>[] = [],
  { order = 'given', minimum = 0 }: { order?: 'given' | 'options'; minimum?: number } = {},
): ChoiceList<T> {
  if (!Number.isSafeInteger(minimum) || minimum < 0 || minimum > item.options.length) {
    throw new RangeError('Invalid list minimum');
  }
  const rank = (values: readonly T[]) =>
    order === 'options' ? [...values].sort((a, b) => item.options.indexOf(a) - item.options.indexOf(b)) : values;
  if (item.options.some((value) => !value || value.includes(','))) {
    throw new RangeError('List choices must be nonempty and comma-free');
  }
  function format(values: readonly T[]) {
    if (values.length < minimum) throw new RangeError('Too few list choices');
    if (new Set(values).size !== values.length) throw new RangeError('Repeated list choice');
    if (values.some((value) => !item.options.includes(value))) throw new RangeError('Unknown list choice');
    return rank(values).join(',');
  }
  format(fallback);
  const defaults = Object.freeze(rank([...fallback]));
  const empty = Object.freeze([] as T[]);
  return {
    options: item.options,
    minimum,
    parse(raw) {
      if (raw === null) return defaults;
      if (raw === '') return minimum ? defaults : empty;
      const values: T[] = [];
      for (const token of raw.split(',')) {
        const value = item.options.find((option) => option === token);
        if (value === undefined || values.includes(value)) return defaults;
        values.push(value);
      }
      return values.length < minimum ? defaults : Object.freeze(rank(values));
    },
    format,
  };
}

/** A finite decimal in the given bounds. Missing or malformed text uses the fallback. */
export function decimal<F extends number | null>({
  min = -Infinity,
  max = Infinity,
  fallback,
}: IntegerOptions & { fallback: F }): Codec<F extends null ? number | null : number> {
  if (!(min <= max)) throw new RangeError('Invalid decimal range');
  const valid = (value: number) => Number.isFinite(value) && value >= min && value <= max;
  if (fallback !== null && !valid(fallback)) throw new RangeError('Default is outside the decimal range');
  return custom(
    (raw) => {
      if (raw === null || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return fallback;
      const value = Number(raw);
      return valid(value) ? value : fallback;
    },
    (value) => {
      if (value === null && fallback === null) return null;
      if (value === null || !valid(value)) throw new RangeError('Expected a finite decimal in range');
      return String(value);
    },
  ) as Codec<F extends null ? number | null : number>;
}

/** Plain text. Empty strings are valid and distinct from a missing parameter. */
export function text({ fallback = '', maxLength = Infinity } = {}): Codec<string> {
  if (!(maxLength === Infinity || Number.isSafeInteger(maxLength) && maxLength >= 0) || fallback.length > maxLength) {
    throw new RangeError('Invalid text length');
  }
  return custom(
    (raw) => raw !== null && raw.length <= maxLength ? raw : fallback,
    (value) => {
      if (typeof value !== 'string' || value.length > maxLength) throw new RangeError('Invalid text');
      return value;
    },
  );
}

/** A calendar date in YYYY-MM-DD form, independent of the browser's time zone. */
export function date({ fallback }: { fallback: string }): Codec<string> {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) && !value.startsWith('0000-') &&
    new Date(value + 'T00:00:00Z').toJSON()?.slice(0, 10) === value;
  if (!valid(fallback)) throw new RangeError('Invalid default date');
  return custom(
    (raw) => raw !== null && valid(raw) ? raw : fallback,
    (value) => {
      if (!valid(value)) throw new RangeError('Expected a valid calendar date');
      return value;
    },
  );
}

export type Interval = readonly [number, number];

/** A finite, ordered pair. Both ends must be within the specified bounds. */
export function interval({ min = -Infinity, max = Infinity, fallback }: IntegerOptions & { fallback: Interval }): Codec<Interval> {
  if (!(min <= max)) throw new RangeError('Invalid interval bounds');
  const pair = numbers(2, { valid: ([low, high]) => min <= low && low <= high && high <= max });
  const freeze = ([low, high]: readonly number[]): Interval => Object.freeze([low, high]);
  pair.format(fallback);
  const defaultValue = freeze(fallback);
  return custom(
    (raw) => {
      const value = pair.parse(raw);
      return value ? freeze(value) : defaultValue;
    },
    (value) => {
      if (value == null) throw new RangeError('Expected an interval');
      return pair.format(value);
    },
  );
}
