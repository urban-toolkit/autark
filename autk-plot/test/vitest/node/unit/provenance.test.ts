import { describe, expect, test } from 'vitest';
import * as autkPlot from '../../../../src';
import type { PlotTransformConfig, ProvenancePair } from '../../../../src';
import { loadGalleryCollection, withSyntheticEvents, type Collection } from '../../../fixtures/fixtures';
import { sourceRows, TRANSFORM_CASES } from '../../../fixtures/baseline-cases';
import { fixtureId } from '../../../fixtures/ids';

/** Builds the provenance graph of a transform run, as `PlotBaseData` does. */
function modelOf(collection: Collection, config: PlotTransformConfig, columns: string[]) {
    const rows = sourceRows(collection);
    const executed = autkPlot.run(rows, config, columns);
    const d0 = { name: 'D0', label: 'features', ids: rows.map(row => autkPlot.featureId(row.autkIds![0])) };
    const { stages, relations, contributions, reducer, rowIds } = executed.provenance;
    return { executed, rowIds, model: new autkPlot.ProvenanceModel([d0, ...stages], relations, contributions, reducer) };
}

const featureIndices = (ids: string[]) => ids.map(id => Number(id.slice('feature:'.length))).sort((a, b) => a - b);

describe('explicit relations agree with accumulated autkIds', () => {
    test.each(TRANSFORM_CASES)('$name', ({ collection, config, columns }) => {
        const { executed, rowIds, model } = modelOf(collection(), config, columns);
        const path = (rowId: string) => model.inverse([rowId]);

        executed.rows.forEach((row, index) => {
            const steps = path(rowIds[index]);
            const d0 = steps[steps.length - 1].ids;
            expect(featureIndices(d0)).toEqual([...(row.autkIds ?? [])].sort((a, b) => a - b));
        });
    });
});

describe('cardinalities and multiplicity', () => {
    test('binning-events is 1:N then N:1, so features and buckets relate N:N', () => {
        const { model } = modelOf(withSyntheticEvents(loadGalleryCollection('mnt_neighs_proj.geojson')),
            { preset: 'binning-events', options: { timestamp: 'date', resolution: 'month' } }, ['sjoin.collect.noise']);

        expect(model.cardinalities.map(c => c.cardinality)).toEqual(['1:N', 'N:1', 'N:N']);
    });

    test('composed weights count how many events a feature puts in each bucket', () => {
        // Yearly buckets gather all events of a feature, so weights above 1 occur.
        const { model } = modelOf(withSyntheticEvents(loadGalleryCollection('mnt_neighs_proj.geojson')),
            { preset: 'binning-events', options: { timestamp: 'date', resolution: 'year' } }, ['sjoin.collect.noise']);

        const expected = new Map<string, number>();
        for (const unit of model.contributions) {
            const key = `${unit.source}|${unit.target}`;
            expected.set(key, (expected.get(key) ?? 0) + 1);
        }
        const composed = new Map(model.composed().map((pair: ProvenancePair) => [`${pair.source}|${pair.target}`, pair.weight]));

        expect(composed).toEqual(expected);
        expect(Math.max(...composed.values())).toBeGreaterThan(1);
    });

});

describe('contribution of a selection to a mark', () => {
    const rowOfFeature0 = 'aggregate:4';

    test('count: k selected units out of the bar count', () => {
        const { model } = modelOf(loadGalleryCollection('mnt_neighs_proj.geojson'), { preset: 'binning-1d', options: { bins: 10 } }, ['shape_area']);
        expect(model.contribution(rowOfFeature0, new Set([0].map(fixtureId)))).toEqual({ selectedUnits: 1, totalUnits: 6, value: 1, totalValue: 6, additive: true });
        expect(model.contribution(rowOfFeature0, new Set([0, 7, 99].map(fixtureId)))).toMatchObject({ selectedUnits: 2, value: 2 });
        expect(model.contribution(rowOfFeature0, new Set([1].map(fixtureId)))).toMatchObject({ selectedUnits: 0, value: null });
    });

    test('sum and avg apply the reducer to the selected units only', () => {
        const collection = loadGalleryCollection('mnt_neighs_proj.geojson');
        const lengths = [0, 7].map(i => Number(collection.features[i].properties!.shape_leng));
        const sum = modelOf(collection, { preset: 'binning-1d', options: { bins: 10, reducer: 'sum', value: 'shape_leng' } }, ['shape_area']).model;
        const avg = modelOf(collection, { preset: 'binning-1d', options: { bins: 10, reducer: 'avg', value: 'shape_leng' } }, ['shape_area']).model;

        expect(sum.contribution(rowOfFeature0, new Set([0, 7].map(fixtureId))).value).toBeCloseTo(lengths[0] + lengths[1]);
        expect(avg.contribution(rowOfFeature0, new Set([0, 7].map(fixtureId)))).toMatchObject({ additive: false });
        expect(avg.contribution(rowOfFeature0, new Set([0, 7].map(fixtureId))).value).toBeCloseTo((lengths[0] + lengths[1]) / 2);
    });
});
