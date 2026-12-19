import { parseFilter } from '@urban-toolkit/autk-core';
import { matching, rectangle } from './ranges.mjs';

// The application keeps both answers to one gesture. An empty sample can
// still have a nonempty result when the rectangle is applied to all lots.
export function brushSnapshot({ selection, extent }) {
  if (extent === null) return null;
  const { x, y } = extent.data ?? {};
  if (x?.kind !== 'numeric' || y?.kind !== 'numeric') {
    throw new TypeError('The lot explorer requires two numeric brush axes');
  }
  return Object.freeze({
    ids: Object.freeze([...selection]),
    filter: rectangle({ area: x.range, height: y.range }),
  });
}

export function presetSnapshot(sample, box) {
  const filter = rectangle(box);
  const ids = matching(sample, filter).map(feature => feature.autkId);
  return Object.freeze({ ids: Object.freeze(ids), filter });
}

// A cleared brush removes the restriction. An active empty brush keeps an
// explicit empty ID filter. Spatial selections continue to use NamedSelection.
export function selectionIntent(snapshot, scope) {
  if (snapshot === null) return { kind: 'clear' };
  if (scope === 'sample') return { kind: 'features', ids: snapshot.ids };
  if (scope === 'all') return { kind: 'predicate', filter: snapshot.filter };
  throw new TypeError('Unknown lot population');
}

export function filterFor(intent) {
  switch (intent.kind) {
    case 'clear': return undefined;
    case 'features': return parseFilter({ op: 'ids', values: intent.ids }, {}, { nulls: 'sql' });
    case 'predicate': return intent.filter;
    default: throw new TypeError('Expected a lot selection');
  }
}
