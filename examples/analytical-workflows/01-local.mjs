import assert from 'node:assert/strict';
import { FeatureIndex } from '@urban-toolkit/autk-core';
import { keys, makeLots, preset, sampleOf } from './lots.mjs';
import { matching, rectangle } from './ranges.mjs';

const lots = makeLots();
const sample = sampleOf(lots);
const box = rectangle(preset);
const marked = matching(sample, box);
const selectedIds = marked.map(f => f.autkId);
const positions = new FeatureIndex(lots).positionsOf(selectedIds);
const allMatches = matching(lots, box);

assert.deepEqual(positions, [2, 0]); // C and A moved when the sample was reversed.
assert.deepEqual(keys(marked), ['A', 'C']);
assert.deepEqual(keys(allMatches), ['A', 'C', 'F']);
console.log('Visible points:', keys(marked), 'Full collection:', keys(allMatches));
