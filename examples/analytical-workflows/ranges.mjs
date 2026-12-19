import { evaluateFilter, parseFilter } from '@urban-toolkit/autk-core';

const fields = { area: 'number', height: 'number' };

// The application accepts only rectangles with two closed endpoints per axis.
export function parseRanges(input) {
  const filter = parseFilter(input, fields, { nulls: 'sql' });
  const root = filter.expression;
  if (root.op !== 'and' || !root.terms.every(term =>
    term.op === 'range' && term.lower === 'closed' && term.upper === 'closed')) {
    throw new TypeError('Expected an intersection of closed, two-sided ranges');
  }
  return filter;
}

export function rectangle({ area, height }) {
  return parseRanges({ op: 'and', terms: [
    { op: 'range', field: 'area', min: area[0], max: area[1] },
    { op: 'range', field: 'height', min: height[0], max: height[1] },
  ] });
}

export function matching(collection, filter) {
  return collection.features.filter(feature => evaluateFilter(filter, {
    autkId: feature.autkId,
    read: field => feature.properties?.[field],
  }) === true);
}
