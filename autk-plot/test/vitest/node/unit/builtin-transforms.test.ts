import { shapeProblems } from '../../../../src/transforms/registry';
import { describe, expect, test } from 'vitest';
import * as autkPlot from '../../../../src';
import { loadGalleryCollection, withSyntheticEvents, withSyntheticSeries } from '../../../fixtures/fixtures';
import { copyOf, register } from '../../../fixtures/transforms';
import type { AutkDatum, PlotTransformConfig, TransformDefinition } from '../../../../src';
import { sourceRows } from '../../../fixtures/baseline-cases';

const regions = () => loadGalleryCollection('mnt_neighs_proj_landuse.geojson');
const rows = () => sourceRows(regions());

// A new public preset needs a representative input and an expected output shape.
type Preset = Exclude<PlotTransformConfig['preset'], 'registered'>;
const inputs: Record<Preset, [shape: string, columns: string[], options?: Record<string, unknown>]> = {
    'binning-1d': ['category-value', ['landuse']],
    'binning-2d': ['binning-2d', ['shape_area', 'landuse']],
    sort: ['sort', ['shape_area']],
    'binning-events': ['series', ['sjoin.collect.noise'], { timestamp: 'date' }],
    'reduce-series': ['series', ['series']],
    'box-stats': ['box-stats', ['landuse', 'shape_area']],
    flows: ['flows', ['ntatype', 'landuse']],
    'binning-hex': ['binning-hex', ['shape_area', 'shape_leng']],
    hierarchy: ['hierarchy', ['landuse', 'cdta2020']],
    cumulative: ['cumulative', ['shape_area']],
    fold: ['fold', ['landuse', 'shape_area', 'shape_leng']],
    density: ['density', ['landuse', 'shape_leng']],
};

describe('built-in transforms are registered definitions', () => {
    test.each(Object.entries(inputs))('%s honors the transform contract', (name, [shape, columns, options = {}]) => {
        const data = withSyntheticSeries(withSyntheticEvents(regions()));
        const definition = autkPlot.registeredTransform(name);
        expect(definition).toMatchObject({ name, shape });
        expect(autkPlot.run(sourceRows(data), { preset: 'registered', name, options }, columns).rows.length).toBeGreaterThan(0);
        expect(autkPlot.checkTransformReport(definition, data, options, columns).violations).toEqual([]);
        expect(() => autkPlot.unregisterTransform(name)).toThrow(/built-in transform/);
    });

    test('shapeOutput gives the extras only for the shape asked', () => {
        const fold = autkPlot.run(rows(), { preset: 'fold' }, ['landuse', 'shape_area', 'shape_leng']);
        expect(autkPlot.shapeOutput(fold, 'fold')?.measures).toEqual(['shape_area', 'shape_leng']);
        expect(autkPlot.shapeOutput(fold, 'hierarchy')).toBeUndefined();
        expect(autkPlot.shapeOutput(undefined, 'fold')).toBeUndefined();
    });

    test('built-in and registered preset names cannot be replaced', () => {
        expect(() => autkPlot.registerTransform(copyOf('binning-1d', 'binning-1d'))).toThrow(/already registered/);
        expect(() => autkPlot.registerTransform(copyOf('binning-1d', 'registered'))).toThrow(/already registered/);
    });

    test('a built-in transform named through the registered preset is the same transform', () => {
        const direct = autkPlot.run(rows(), { preset: 'binning-1d', options: { bins: 5 } }, ['shape_area']);
        const named = autkPlot.run(rows(), { preset: 'registered', name: 'binning-1d', options: { bins: 5 } }, ['shape_area']);
        expect(named.rows).toEqual(direct.rows);
        expect(named.provenance).toEqual(direct.provenance);
        expect(named).toMatchObject({ preset: 'registered', name: 'binning-1d', shape: 'category-value' });
    });

    test('an unknown transform is an error, not another transform', () => {
        expect(() => autkPlot.run(rows(), { preset: 'nope' } as never, ['shape_area'])).toThrow(/registeredTransform: no transform is registered as "nope"/);
    });
});

describe('the shape is checked for every transform', () => {
    const hierarchyRows = () => autkPlot.run(rows(), { preset: 'hierarchy' }, ['landuse']);

    test('a run whose rows lack a field of the shape is refused, naming the field', () => {
        register({ name: 'no-path', shape: 'hierarchy', run: (input, options, columns) => {
            const output = hierarchyRows();
            void input; void options; void columns;
            return { rows: (output.rows as AutkDatum[]).map(({ path, ...row }) => { void path; return row; }) as AutkDatum[], provenance: output.provenance, depth: 1 };
        } });
        expect(() => autkPlot.run(rows(), { preset: 'registered', name: 'no-path' }, ['landuse'])).toThrow(/lacks .*"path".* required by the "hierarchy" shape/);
    });

    test('a run without the extras of its shape is refused, and the checker reports it as invariant 0', () => {
        const noDepth: TransformDefinition = { name: 'no-depth', shape: 'hierarchy', run: () => {
            const { rows: out, provenance } = hierarchyRows();
            return { rows: out as AutkDatum[], provenance };
        } };
        register(noDepth);
        expect(() => autkPlot.run(rows(), { preset: 'registered', name: 'no-depth' }, ['landuse'])).toThrow('the "hierarchy" shape needs "depth" in the output');
        const report = autkPlot.checkTransformReport(noDepth, regions(), {}, ['landuse']);
        expect(report.violations).toEqual([{ invariant: 0, message: 'the "hierarchy" shape needs "depth" in the output' }]);
    });
});

test('a row missing a field of its shape names only that field', () => {
    const output = autkPlot.run(rows(), { preset: 'binning-1d', options: { bins: 5 } }, ['shape_area']);
    const incomplete = { ...output, rows: [{ label: 'a', autkIds: output.rows[0].autkIds }] };
    expect(shapeProblems(incomplete, 'category-value')).toEqual(['row 0 lacks "value", required by the "category-value" shape']);
});
