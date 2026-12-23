import { ensureAutkIds, getFeatureIds, allocateFeatureId } from '@urban-toolkit/autk-core';
import { describe, expect, it } from 'vitest';
import { ComputeGpgpu } from '../../../../../../src';
import { groupsFor, relatedRows } from '../../../../../../src/pipelines/gpgpu/feature-sets';
import { rows } from '../../../../../fixtures/rows';

describe('membership and provenance', () => {
    it('groups typed keys in first-seen order with source IDs', () => {
        const groups = groupsFor(rows([23, 47, 8]), { type: 'group', groupBy: 'key' });
        expect([...groups.members]).toEqual([0, 2, 1]);
        expect([...groups.offsets]).toEqual([0, 2, 3]);
        expect(groups.output.features.map((f) => f.properties)).toEqual([
            { key: 1, sourceAutkIds: [23, 8] },
            { key: '1', sourceAutkIds: [47] },
        ]);
        expect(() => groupsFor(rows([1]), { type: 'group', groupBy: 'absent' })).toThrow(/keys/);
    });
    it('resolves overlapping lists and rejects unknown and duplicate IDs', () => {
        const collection = ensureAutkIds(rows([91, 45]));
        const secondary = rows([77, 88]);
        const [a, b] = getFeatureIds(collection);
        const [x, y] = getFeatureIds(secondary);
        const set = {
            collection: secondary,
            variableMapping: { v: 'v' },
            members: new Map([
                [b, [x]],
                [a, [y, x]],
            ]),
        };
        expect([...relatedRows(collection, set)!.members]).toEqual([1, 0, 0]);
        set.members.set(a, [x, x]);
        expect(() => relatedRows(collection, set)).toThrow(/duplicate/);
        set.members.set(a, [allocateFeatureId()]);
        expect(() => relatedRows(collection, set)).toThrow(/Unknown/);
    });
    it('returns an empty collection without invoking a scan on zero rows', async () => {
        const result = await new ComputeGpgpu().run({
            scope: { type: 'collection' },
            collection: rows([]),
            variableMapping: { v: 'v' },
            wgslBody: 'return vAt(0u);',
            resultField: 'v',
        });
        expect(result.features).toEqual([]);
    });
});
