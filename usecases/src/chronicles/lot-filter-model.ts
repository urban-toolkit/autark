import { parseFilter, type Filter, type ParsedFilter } from '@urban-toolkit/autk-core';
import type { Metric } from './data';

export const numericFilterAttributes = [
  'lotarea',
  'assessland',
  'assesstot',
  'officearea',
  'resarea',
  'numbldgs',
] as const satisfies readonly Metric[];
export const categoryFilterAttributes = {
  landuse: 'Land use code',
  bldgclass: 'Building class',
  spdist1: 'Special purpose district',
} as const;

export type NumericAttribute = (typeof numericFilterAttributes)[number];
type CategoryAttribute = keyof typeof categoryFilterAttributes;
export type LotFilterAttribute = NumericAttribute | CategoryAttribute;
export type NumericRange = readonly [number, number];
export type LotFilterRange = NumericRange | readonly string[];
export type ScatterRange = { x: NumericRange; y: NumericRange };
type HistogramCondition = { id: string; kind?: 'histogram'; attribute: LotFilterAttribute; range: LotFilterRange };
type ScatterCondition = { id: string; kind: 'scatter'; x: NumericAttribute; y: NumericAttribute; range: ScatterRange };
export type LotCondition = HistogramCondition | ScatterCondition;
export type PlotFilters = { expression: string; conditions: readonly LotCondition[] };
export const emptyPlotFilters: PlotFilters = Object.freeze({
  expression: '',
  conditions: Object.freeze([]),
});

export function isNumericAttribute(attribute: string): attribute is NumericAttribute {
  return (numericFilterAttributes as readonly string[]).includes(attribute);
}

export function isLotFilterAttribute(attribute: string): attribute is LotFilterAttribute {
  return (
    typeof attribute === 'string' &&
    (isNumericAttribute(attribute) || Object.prototype.hasOwnProperty.call(categoryFilterAttributes, attribute))
  );
}

export function defaultFilterExpression(conditions: readonly LotCondition[]) {
  return conditions.map(({ id }) => id).join(' AND ');
}

const fields = {
  ...Object.fromEntries(numericFilterAttributes.map(name => [name, 'number' as const])),
  ...Object.fromEntries(Object.keys(categoryFilterAttributes).map(name => [name, 'string' as const])),
};

function between(attribute: NumericAttribute, range: unknown, integer: boolean): Filter {
  if (!isNumericAttribute(attribute) || !Array.isArray(range) || range.length !== 2) {
    throw new Error('Invalid numeric plot filter.');
  }
  const [lower, upper] = range;
  const isBound = integer ? Number.isSafeInteger : Number.isFinite;
  if (!isBound(lower) || !isBound(upper) || lower > upper) throw new Error('Invalid numeric plot range.');
  return { op: 'range', field: attribute, min: lower, max: upper };
}

function conditionFilter(condition: LotCondition): Filter {
  if (condition.kind === 'scatter') {
    const x = between(condition.x, condition.range?.x, false);
    const y = between(condition.y, condition.range?.y, false);
    return { op: 'and', terms: [x, y] };
  }
  const { attribute, range } = condition;
  if (!isLotFilterAttribute(attribute)) throw new Error('Unknown lot attribute.');
  if (!Array.isArray(range)) throw new Error('Invalid histogram range.');
  if (isNumericAttribute(attribute)) {
    return between(attribute, range, true);
  }
  if (!range.length || range.some((value) => typeof value !== 'string' || !value || value.includes('\0'))) {
    throw new Error('Invalid histogram categories.');
  }
  return { op: 'in', field: attribute, values: range };
}

/** Keep the editor grammar and saved IDs local. Missing values fail before NOT is applied. */
export function plotFilterPredicate({ expression, conditions }: PlotFilters): ParsedFilter | null {
  if (!conditions.length) return null;
  const predicates = new Map(conditions.map(condition => [condition.id, conditionFilter(condition)]));
  const tokens =
    (expression || defaultFilterExpression(conditions)).toUpperCase().match(/F[1-9]\d*|AND|OR|NOT|\S/g) ?? [];
  if (tokens.length > 512) throw new Error('The filter expression is too long.');
  let index = 0;

  function term(): Filter {
    const token = tokens[index++];
    if (token === 'NOT') {
      const inner = term();
      return inner.op === 'not' ? inner.term : { op: 'not', term: inner };
    }
    if (token === '(') {
      const predicate = or();
      if (tokens[index++] !== ')') throw new Error('Close the parenthesis in the filter expression.');
      return predicate;
    }
    const predicate = predicates.get(token);
    if (predicate) return predicate;
    if (/^F\d+$/.test(token ?? '')) throw new Error(`Brush a range on ${token} before applying it.`);
    throw new Error('Use filter IDs with AND, OR, NOT, or parentheses.');
  }

  function and(): Filter {
    const parts = [term()];
    while (tokens[index] === 'AND') {
      index++;
      parts.push(term());
    }
    return parts.length === 1 ? parts[0] : { op: 'and', terms: parts };
  }

  function or(): Filter {
    const parts = [and()];
    while (tokens[index] === 'OR') {
      index++;
      parts.push(and());
    }
    return parts.length === 1 ? parts[0] : { op: 'or', terms: parts };
  }

  const predicate = or();
  if (index !== tokens.length) throw new Error('Use AND or OR between filters.');
  return parseFilter(predicate, fields, { nulls: 'false-at-leaf' });
}

export function readPlotFilters(raw: string | null): PlotFilters {
  if (!raw) return emptyPlotFilters;
  try {
    const { conditions, expression } = JSON.parse(raw) as PlotFilters;
    if (typeof expression !== 'string' || !Array.isArray(conditions) || !conditions.length) return emptyPlotFilters;
    const ids = new Set<string>();
    for (const condition of conditions) {
      if (
        !condition ||
        typeof condition.id !== 'string' ||
        !/^F[1-9]\d*$/.test(condition.id) ||
        !Number.isSafeInteger(Number(condition.id.slice(1))) ||
        ids.has(condition.id) ||
        (condition.kind !== undefined && condition.kind !== 'histogram' && condition.kind !== 'scatter')
      )
        return emptyPlotFilters;
      ids.add(condition.id);
    }
    plotFilterPredicate({ conditions, expression });
    return Object.freeze({
      conditions: Object.freeze(
        conditions.map((condition) => {
          if (condition.kind === 'scatter') {
            const { id, kind, x, y, range } = condition;
            return Object.freeze({
              id,
              kind,
              x,
              y,
              range: Object.freeze({ x: Object.freeze(range.x), y: Object.freeze(range.y) }),
            });
          }
          const { id, attribute, range } = condition;
          return Object.freeze({ id, attribute, range: Object.freeze(range) });
        }),
      ),
      expression,
    });
  } catch {
    return emptyPlotFilters;
  }
}

export function writePlotFilters(filters: PlotFilters) {
  return filters.conditions.length
    ? JSON.stringify({ conditions: filters.conditions, expression: filters.expression })
    : null;
}

export type LotFrequency = { value: number | string; count: number };
export type HistogramBin = { label: string; count: number; range: LotFilterRange; tail?: 'lower' | 'upper' };

function weightedPercentile(frequencies: LotFrequency[], count: number, percentile: number) {
  const rank = Math.ceil((count * percentile) / 100);
  let cumulative = 0;
  for (const row of frequencies) {
    cumulative += row.count;
    if (cumulative >= rank) return Number(row.value);
  }
  return Number(frequencies[frequencies.length - 1].value);
}

export function histogramBins(attribute: LotFilterAttribute, frequencies: LotFrequency[]): HistogramBin[] {
  if (!frequencies.length) return [];
  if (!isNumericAttribute(attribute)) {
    return frequencies.map(({ value, count }) => ({ label: String(value), count, range: [String(value)] }));
  }
  const bins: HistogramBin[] = [];
  const hasZero = Number(frequencies[0].value) === 0;
  const positive = hasZero ? frequencies.slice(1) : frequencies;
  if (hasZero) bins.push({ label: '0', count: frequencies[0].count, range: [0, 0] });
  if (!positive.length) return bins;

  const minimum = Number(positive[0].value);
  const maximum = Number(positive[positive.length - 1].value);
  const count = positive.reduce((sum, row) => sum + row.count, 0);
  const lower = weightedPercentile(positive, count, 2);
  const upper = weightedPercentile(positive, count, 98);
  if (minimum < lower) bins.push({ label: `<${lower}`, count: 0, range: [minimum, lower - 1], tail: 'lower' });
  const coreBins = 12 - bins.length - Number(upper < maximum);
  const logMin = Math.log(lower);
  const step = (Math.log(upper + 1) - logMin) / coreBins;
  const edges = [
    ...new Set(Array.from({ length: coreBins }, (_, i) => Math.round(Math.exp(logMin + i * step)))),
  ].filter((boundary) => boundary <= upper);
  edges.push(upper + 1);
  for (let i = 0; i + 1 < edges.length; i++) {
    const start = edges[i];
    const end = edges[i + 1] - 1;
    bins.push({ label: start === end ? String(start) : `${start}–${end}`, count: 0, range: [start, end] });
  }
  if (upper < maximum) bins.push({ label: `>${upper}`, count: 0, range: [upper + 1, maximum], tail: 'upper' });
  let index = Number(hasZero);
  for (const row of positive) {
    const value = Number(row.value);
    while (value > Number(bins[index].range[1])) index++;
    bins[index].count += row.count;
  }
  return bins;
}
