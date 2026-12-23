import { describe, expect, test } from 'vitest';
import * as autkPlot from '../../../../src';
import { loadGalleryCollection } from '../../../fixtures/fixtures';
import { effectiveBox } from '../../../fixtures/svg-geometry';

const featureIndices = (ids: string[]) => ids.map(id => Number(id.slice('feature:'.length))).sort((a, b) => a - b);

const histogram = (): autkPlot.UnifiedPlotConfig => ({
    type: 'barchart',
    collection: loadGalleryCollection('mnt_neighs_proj.geojson'),
    attributes: { axis: ['shape_area', '@transform'] },
    transform: { preset: 'binning-1d', options: { bins: 10 } },
    events: [autkPlot.PlotEvent.CLICK],
});

describe('the histogram-brush example of the gallery', () => {
    const plot = new autkPlot.AutkPlot(document.createElement('div'), histogram());
    const { stages, cardinalities } = plot.provenance;

    // The empty range (bin 8) is a row too, with no feature: the axis does not skip it.
    test('stage sizes are D0 38, D1 10, D2 10, M 10', () => {
        expect(stages.map(stage => [stage.name, stage.ids.length])).toEqual([['D0', 38], ['D1', 10], ['D2', 10], ['M', 10]]);
    });

    test('feature 0 follows bin:4 → aggregate:4 → mark:aggregate:4', () => {
        expect(plot.provenance.direct([plot.getFeatureIds()[0]]).map(step => step.ids)).toEqual([
            ['feature:0'], ['bin:4'], ['aggregate:4'], ['mark:aggregate:4'],
        ]);
    });

    test('mark 4 traces back to features 0, 7, 8, 10, 26, 29', () => {
        const path = plot.provenance.inverse(['mark:aggregate:4']);
        expect(path.map(step => step.stage)).toEqual(['M', 'D2', 'D1', 'D0']);
        expect(featureIndices(path[3].ids)).toEqual([0, 7, 8, 10, 26, 29]);
    });

    test('bin 8 is empty: its aggregate is a mark of value 0 that no feature reaches', () => {
        expect(stages[1].ids).toContain('bin:8');
        expect(plot.provenance.relations[0].pairs.some(pair => pair.target === 'bin:8')).toBe(false);
        expect(plot.provenance.relations[1].pairs.filter(pair => pair.source === 'bin:8').map(pair => pair.target)).toEqual(['aggregate:8']);
        expect(plot.provenance.inverse(['mark:aggregate:8'])[3].ids).toEqual([]);
    });

    test('cardinalities are N:1, 1:1, 1:1 and N:1 overall', () => {
        expect(cardinalities.map(c => `${c.source}→${c.target} ${c.cardinality}`)).toEqual([
            'D0→D1 N:1', 'D1→D2 1:1', 'D2→M 1:1', 'D0→M N:1',
        ]);
    });
});

describe('untransformed plots', () => {
    test('a plot without transform is one-to-one from features to marks', () => {
        const plot = new autkPlot.AutkPlot(document.createElement('div'), {
            type: 'scatterplot',
            collection: loadGalleryCollection('mnt_neighs_proj.geojson'),
            attributes: { axis: ['shape_area', 'shape_leng'] },
        });
        expect(plot.provenance.cardinalities).toEqual([{ source: 'D0', target: 'M', cardinality: '1:1' }]);
    });
});

describe('segregated barchart', () => {
    const render = (config: Partial<autkPlot.UnifiedPlotConfig> = {}) => {
        const div = document.createElement('div');
        const plot = new autkPlot.AutkPlot(div, { ...histogram(), ...config });
        const bar = (mark: string) => div.querySelector<SVGRectElement>(`.autkMark[data-autk-provenance="${mark}"]`)!;
        const partials = () => Array.from(div.querySelectorAll<SVGRectElement>('.autkPartial'));
        const height = (node: Element) => effectiveBox(node)!.height;
        return { div, plot, bar, partials, height };
    };

    test('an external selection colors only the contributed part of the bar', () => {
        const { plot, bar, partials, height } = render();
        plot.setSelection([plot.getFeatureIds()[0]]);

        const [part] = partials();
        expect(partials()).toHaveLength(1);
        expect(part.getAttribute('data-autk-provenance')).toBe('mark:aggregate:4');
        expect(part.getAttribute('data-autk-units')).toBe('1/6');
        expect(height(part)).toBeCloseTo(height(bar('mark:aggregate:4')) / 6);
        expect(bar('mark:aggregate:4').style.fill).not.toBe(autkPlot.PlotStyle.highlight);
    });

    test('two selected features fill 2/6 and clearing removes the part', () => {
        const { plot, bar, partials, height } = render();
        plot.setSelection([plot.getFeatureIds()[0], plot.getFeatureIds()[7]]);
        expect(height(partials()[0])).toBeCloseTo(height(bar('mark:aggregate:4')) * 2 / 6);

        plot.instance.setSelection([]);
        expect(partials()).toHaveLength(0);
    });

    test('selecting a whole bar locally keeps the whole-bar highlight', () => {
        const { div, partials } = render();
        div.querySelectorAll('.autkMark')[4].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(partials()).toHaveLength(0);
    });

    test('avg draws the subset statistic as a narrower inner bar', () => {
        const { plot, bar, partials } = render({
            transform: { preset: 'binning-1d', options: { bins: 10, reducer: 'avg', value: 'shape_leng' } },
        });
        plot.setSelection([plot.getFeatureIds()[0]]);
        const width = (node: Element) => effectiveBox(node)!.width;
        expect(width(partials()[0])).toBeCloseTo(width(bar('mark:aggregate:4')) / 2);
    });

    test('selections use the provenance color, on parts and on whole marks', () => {
        const hex = (color: string) => '#' + (color.match(/\d+/g) ?? []).map(n => Number(n).toString(16).padStart(2, '0')).join('');
        const segregated = render();
        segregated.plot.setSelection([segregated.plot.getFeatureIds()[0]]);
        expect(hex(segregated.partials()[0].style.fill)).toBe(autkPlot.PlotStyle.provenance);

        const local = render();
        local.div.querySelectorAll('.autkMark')[4].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(hex(local.bar('mark:aggregate:4').style.fill)).toBe(autkPlot.PlotStyle.provenance);
    });
});
