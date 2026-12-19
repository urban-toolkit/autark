import { applyCollectionChanges } from '@urban-toolkit/autk-core';

// The app owns the score range and chooses which complete rows to persist.
export function previewScore(base, { id, score }) {
  if (!Number.isFinite(score) || score < 0 || score > 1) throw new RangeError('Invalid score');
  const changes = [
    { op: 'set', id, path: ['compute', 'score'], value: score },
  ];
  const { collection: preview, summary } = applyCollectionChanges(base, changes);
  const affected = new Set(summary.affectedIds);
  const features = preview.features.filter(feature => affected.has(feature.autkId));
  return { preview, changes, completeRows: { type: 'FeatureCollection', features } };
}
