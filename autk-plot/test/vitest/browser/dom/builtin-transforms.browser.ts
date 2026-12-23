import { describe, expect, test, onTestFinished } from 'vitest';
import * as autkPlot from '../../../../src';
import { loadGalleryCollection, withSyntheticEvents } from '../../../fixtures/fixtures';
import { copyOf, register } from '../../../fixtures/transforms';
import type { UnifiedPlotConfig } from '../../../../src';
import type { Collection } from '../../../fixtures/fixtures';
import { installSvgBBox } from '../../../fixtures/svg-geometry';

const regions = () => loadGalleryCollection('mnt_neighs_proj_landuse.geojson');

function mount(config: Omit<UnifiedPlotConfig, 'collection'>, collection: Collection = regions()) {
    const div = document.createElement('div');
    const plot = new autkPlot.AutkPlot(div, { width: 480, height: 320, collection, ...config } as UnifiedPlotConfig);
    onTestFinished(() => plot.destroy());
    return { div, plot, marks: () => Array.from(div.querySelectorAll('.autkMark')) };
}

/** Every mark of a drawing, with its attributes. */
const drawingOf = (div: HTMLElement) => Array.from(div.querySelectorAll('.autkMark'))
    .map(mark => `${mark.tagName} ${Array.from(mark.attributes).map(a => `${a.name}=${a.value}`).sort().join(' ')}`);

describe('a plot reads a transform by its row shape, built-in or user alike', () => {
    test('a user transform with hierarchy rows draws the treemap the built-in hierarchy draws', () => {
        installSvgBBox();
        register(copyOf('hierarchy', 'my-hierarchy'));
        const axis = { attributes: { axis: ['landuse', 'cdta2020'] } };
        const builtIn = mount({ type: 'treemap', ...axis, transform: { preset: 'hierarchy' } });
        const user = mount({ type: 'treemap', ...axis, transform: { preset: 'registered', name: 'my-hierarchy' } });
        expect(user.marks().length).toBeGreaterThan(0);
        expect(drawingOf(user.div)).toEqual(drawingOf(builtIn.div));
    });

    test('a plot that reads extras of a shape gets them from a user transform too (radar: measures; hexbin: grid)', () => {
        installSvgBBox();
        register(copyOf('fold', 'my-fold'));
        register(copyOf('binning-hex', 'my-hex'));
        const radar = { attributes: { axis: ['landuse', 'shape_area', 'shape_leng'] } };
        expect(drawingOf(mount({ type: 'radar', ...radar, transform: { preset: 'registered', name: 'my-fold' } }).div))
            .toEqual(drawingOf(mount({ type: 'radar', ...radar, transform: { preset: 'fold' } }).div));
        const hex = { attributes: { axis: ['shape_area', 'shape_leng'] } };
        expect(drawingOf(mount({ type: 'hexbin', ...hex, transform: { preset: 'registered', name: 'my-hex' } }).div))
            .toEqual(drawingOf(mount({ type: 'hexbin', ...hex, transform: { preset: 'binning-hex' } }).div));
    });

    test('a plot refuses a transform whose name and shape it does not read', () => {
        register(copyOf('binning-1d', 'my-bins'));
        register(copyOf('binning-events', 'my-events'));
        expect(() => mount({ type: 'treemap', attributes: { axis: ['landuse', '@transform'] }, transform: { preset: 'registered', name: 'my-bins' } }))
            .toThrow('Treemap only supports the hierarchy transform preset.');
        // The calendar reads any series of days; a series of other buckets is refused by what it draws.
        const events = (resolution: string) => ({ type: 'calendar' as const, attributes: { axis: ['sjoin.collect.noise', '@transform'] }, transform: { preset: 'registered' as const, name: 'my-events', options: { timestamp: 'date', resolution } } });
        expect(mount(events('day'), withSyntheticEvents(regions())).div.querySelectorAll('.autkMark').length).toBeGreaterThan(0);
        expect(() => mount(events('month'), withSyntheticEvents(regions()))).toThrow('Calendar requires daily buckets (YYYY-MM-DD).');
    });

    test('the waffle reads any counting transform of category-value rows, one square per feature', () => {
        register(copyOf('binning-1d', 'my-bins'));
        const { div } = mount({ type: 'waffle', attributes: { axis: ['landuse', '@transform'] }, transform: { preset: 'registered', name: 'my-bins' } });
        expect(div.querySelectorAll('.autkMark')).toHaveLength(regions().features.length);
        expect(() => mount({ type: 'waffle', attributes: { axis: ['landuse', '@transform'] }, transform: { preset: 'registered', name: 'my-bins', options: { reducer: 'sum', value: 'shape_leng' } } }))
            .toThrow();
    });

    test('a reducer the plot cannot draw is refused for every transform alike', () => {
        register(copyOf('binning-1d', 'my-bins'));
        const avg = { reducer: 'avg', value: 'shape_leng' };
        const axis = { attributes: { axis: ['landuse', '@transform'] } };
        expect(() => mount({ type: 'pie', ...axis, transform: { preset: 'binning-1d', options: avg } as never })).toThrow('Pie chart requires an additive reducer (count or sum).');
        expect(() => mount({ type: 'pie', ...axis, transform: { preset: 'registered', name: 'my-bins', options: avg } })).toThrow('Pie chart requires an additive reducer (count or sum).');
    });

    test('rows that are the source features themselves (the sort shape) map a selection one to one, with no @transform value', () => {
        register(copyOf('sort', 'my-sort'));
        const table = mount({ type: 'table', attributes: { axis: ['ntaname', 'shape_area'] }, transform: { preset: 'registered', name: 'my-sort', options: { column: 'shape_area' } } });
        expect(table.plot.instance['_selectionProjection']).toBe('bijective');
        expect(() => mount({ type: 'table', attributes: { axis: ['ntaname', '@transform'] }, transform: { preset: 'registered', name: 'my-sort' } }))
            .toThrow("'@transform' cannot be used with the 'my-sort' preset.");
    });
});
