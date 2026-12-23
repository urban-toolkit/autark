import type { PlotType, UnifiedPlotConfig } from '../../src';
import { loadGalleryCollection, withSyntheticEvents } from './fixtures';

export const collection = () => withSyntheticEvents(loadGalleryCollection('mnt_neighs_proj_landuse.geojson'));
const events = { axis: ['sjoin.collect.noise', '@transform'] };
const daily = { preset: 'binning-events' as const, options: { timestamp: 'date', resolution: 'day' as const } };
type Config = Omit<UnifiedPlotConfig, 'type' | 'collection'>;

/** The catalog configurations (as in the filter test), built-in types only. */
export const builtinConfigs: Record<Exclude<PlotType, 'registered'>, Config> = {
    scatterplot: { attributes: { axis: ['shape_area', 'shape_leng'] } },
    barchart: { attributes: { axis: ['shape_area', '@transform'] }, transform: { preset: 'binning-1d' } },
    'parallel-coordinates': { attributes: { axis: ['shape_area', 'shape_leng', 'landuse'] } },
    table: { attributes: { axis: ['ntaname', 'landuse'] } },
    linechart: { attributes: events, transform: { preset: 'binning-events', options: { timestamp: 'date' } } },
    heatmatrix: { attributes: { axis: ['shape_area', 'landuse'], color: '@transform' }, transform: { preset: 'binning-2d' } },
    boxplot: { attributes: { axis: ['landuse', 'shape_area'] }, transform: { preset: 'box-stats' } },
    sankey: { attributes: { axis: ['landuse', 'cdta2020'] }, transform: { preset: 'flows' } },
    pie: { attributes: { axis: ['landuse', '@transform'] }, transform: { preset: 'binning-1d' } },
    donut: { attributes: { axis: ['cdta2020', '@transform'] }, transform: { preset: 'binning-1d' } },
    areachart: { attributes: events, transform: { preset: 'binning-events', options: { timestamp: 'date' } } },
    bubble: { attributes: { axis: ['shape_area', 'shape_leng', 'shape_area'] } },
    hexbin: { attributes: { axis: ['shape_area', 'shape_leng'] }, transform: { preset: 'binning-hex', options: { radius: 24 } } },
    calendar: { attributes: events, transform: daily },
    waffle: { attributes: { axis: ['landuse', '@transform'] }, transform: { preset: 'binning-1d' } },
    stackedbar: { attributes: { axis: ['cdta2020', 'landuse'] }, transform: { preset: 'hierarchy' } },
    treemap: { attributes: { axis: ['landuse', 'cdta2020'] }, transform: { preset: 'hierarchy' } },
    sunburst: { attributes: { axis: ['landuse', 'cdta2020'] }, transform: { preset: 'hierarchy' } },
    radar: { attributes: { axis: ['landuse', 'shape_area', 'shape_leng'] }, transform: { preset: 'fold' } },
    ecdf: { attributes: { axis: ['shape_leng'] }, transform: { preset: 'cumulative' } },
    pareto: { attributes: { axis: ['cdta2020'] }, transform: { preset: 'cumulative' } },
    chord: { attributes: { axis: ['landuse', 'cdta2020'] }, transform: { preset: 'flows' } },
    density: { attributes: { axis: ['shape_leng'] }, transform: { preset: 'density' } },
    violin: { attributes: { axis: ['landuse', 'shape_leng'] }, transform: { preset: 'density' } },
};
