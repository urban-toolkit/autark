import type { AutkId } from '@urban-toolkit/autk-core';
/**
 * Binning-2d transform preset.
 *
 * Groups rows by a pair of columns (x, y) and reduces a value column within each cell. Each axis
 * is binned as in `binning-1d`: categories by their string value, numbers by fixed-width range.
 * The source features (`autkIds`) of all rows in a cell are merged.
 */

import { valueAtPath } from '@urban-toolkit/autk-core';

import type { AutkDatum } from '../../types-plot';
import type { Binning2dTransformConfig } from '../../api';
import type { TransformDefinition } from '../registry';
import type { ProvenanceId, TransformProvenance } from '../../types-provenance';

import { collectBuckets } from '../kernel';
import { binnedProvenance, indexedBins } from '../provenance';
import { buildBinMapper } from './binning-1d';

// ---- Executed transform -------------------------------------------------

/** Result produced by `runBinning2d`. */
export type ExecutedBinning2dTransform = {
    /** Preset discriminator identifying the executed transform. */
    preset: 'binning-2d';
    /** Aggregated cell rows ready for downstream heat-matrix rendering. */
    rows: Binning2dCellRow[];
    /** Provenance `D0 features → D1 cells → D2 aggregates`, aligned with `rows`. */
    provenance: TransformProvenance;
};

/** A single aggregated cell ready for plot rendering. */
export type Binning2dCellRow = {
    /** Bin label for the x axis — category string or formatted numeric range such as `"1k-2k"`. */
    x: string;
    /** Bin label for the y axis — category string or formatted numeric range such as `"1k-2k"`. */
    y: string;
    /** Numeric sort key for the x bin (bin index for quantitative, insertion order for categorical). */
    xOrder: number;
    /** Numeric sort key for the y bin (bin index for quantitative, insertion order for categorical). */
    yOrder: number;
    /** The reduced numeric result (count, sum, avg, min, or max) for this cell. */
    value: number;
    /** How many rows fell into this cell. */
    count: number;
    /** Merged source feature ids from all rows in this cell, used for selection linking. */
    autkIds: AutkId[];
};

// ---- Runner -------------------------------------------------------------

/**
 * Runs a binning-2d transform and returns plot-ready cell rows.
 *
 * Builds a bin mapper for each axis, then groups rows by their (x, y) bin pair (never by label, so
 * two cells never merge) and reduces the value column with the configured reducer.
 *
 * @param rows Input feature rows.
 * @param options Transform options (`transform.options`): reducer, bins per axis, and value column.
 * @param columns `columns[0]` is the x column, `columns[1]` the y column.
 * @returns Rows of the `binning-2d` shape and their provenance.
 */
export function runBinning2d(
    rows: AutkDatum[],
    options: NonNullable<Binning2dTransformConfig['options']>,
    columns: string[],
): Omit<ExecutedBinning2dTransform, 'preset'> {
    const xAttr = columns[0] ?? '';
    const yAttr = columns[1] ?? '';
    const valueAttr = options.value;
    const reducer = options.reducer ?? 'count';
    const binsX = options.binsX ?? 10;
    const binsY = options.binsY ?? 10;

    const xMapper = buildBinMapper(rows, xAttr, binsX);
    const yMapper = buildBinMapper(rows, yAttr, binsY);

    // Composite key separator unlikely to appear in bin labels.
    const SEP = '\0';

    const reduced = collectBuckets({
        rows,
        bucketOf: (row) => {
            const xKey = xMapper.key(valueAtPath(row, xAttr));
            const yKey = yMapper.key(valueAtPath(row, yAttr));
            return `${xKey}${SEP}${yKey}`;
        },
        valueOf: (reducer === 'count' || !valueAttr) ? undefined : (row) => {
            const v = Number(valueAtPath(row, valueAttr));
            return Number.isFinite(v) ? v : null;
        },
        reducer,
    });

    // Cells are identified by the indices of their x and y bins, empty cells included.
    const keys = reduced.map(bucket => bucket.key);
    const xBins = indexedBins(xMapper.keys(), keys.map(key => key.slice(0, key.indexOf(SEP))), 'x');
    const yBins = indexedBins(yMapper.keys(), keys.map(key => key.slice(key.indexOf(SEP) + 1)), 'y');
    const cells = new Map<string, ProvenanceId>();
    for (const [xKey, xId] of xBins) {
        for (const [yKey, yId] of yBins) {
            cells.set(`${xKey}${SEP}${yKey}`, `cell:${xId.slice(2)},${yId.slice(2)}`);
        }
    }

    return {
        provenance: binnedProvenance({
            rows,
            buckets: reduced,
            bins: cells,
            binLabel: 'cells',
            rowKeys: keys,
            reducer,
        }),
        rows: reduced.map(bucket => {
            const sepIdx = bucket.key.indexOf(SEP);
            const xKey = bucket.key.slice(0, sepIdx);
            const yKey = bucket.key.slice(sepIdx + 1);
            return {
                x: xMapper.label(xKey),
                y: yMapper.label(yKey),
                xOrder: xMapper.order(xKey),
                yOrder: yMapper.order(yKey),
                value: bucket.value,
                count: bucket.count,
                autkIds: bucket.autkIds,
            };
        }),
    };
}

// ---- Definition ---------------------------------------------------------

/** Rows binned by two columns: one row per cell of the grid. */
export const binning2d: TransformDefinition = {
    name: 'binning-2d',
    label: 'Cells of two columns',
    shape: 'binning-2d',
    run: runBinning2d,
};
