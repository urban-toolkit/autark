import type { AxisDomain, AxisScale } from 'd3';
import type { BrushAxisExtent, BrushExtent, BrushReplayResult, DataBrushExtent } from './types-events';

type PixelRange = [number, number];
type Failure = Extract<BrushReplayResult, { applied: false }>;
type Projection = { applied: true; pixels: PixelRange; clipped: boolean } | Failure;
export type BrushProjection = { applied: true; pixels: BrushExtent['pixels']; clipped: boolean } | Failure;

export interface BrushAxis {
    read(pixels: PixelRange): BrushAxisExtent | undefined;
    project(extent: BrushAxisExtent): Projection;
}

const invalid = { applied: false, reason: 'invalid' } as const;
const unavailable = { applied: false, reason: 'no-scale' } as const;

/** Both directions use the actual scale of this drawing, including reversed and nonlinear axes. */
export function brushAxis<D extends AxisDomain>(scale: AxisScale<D>): BrushAxis {
    return {
        read([low, high]) {
            if ('invert' in scale && typeof scale.invert === 'function') {
                const a: unknown = scale.invert(low);
                const b: unknown = scale.invert(high);
                if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
                    const domain: [number, number] = [Math.min(a, b), Math.max(a, b)];
                    return { kind: 'numeric', domain };
                }
            } else if (typeof scale.bandwidth === 'function') {
                const width = scale.bandwidth();
                const keys = scale.domain().filter(key => {
                    const position = scale(key);
                    return position !== undefined && position <= high && position + width >= low;
                }).map(String);
                return { kind: 'categorical', keys };
            }
            return undefined;
        },

        project(extent) {
            const domain = scale.domain();
            if (extent.kind === 'numeric') {
                const bounds = extent.domain;
                if (!Array.isArray(bounds) || bounds.length !== 2 || !bounds.every(Number.isFinite) || bounds[0] > bounds[1]) return invalid;
                if (!('invert' in scale) || typeof scale.invert !== 'function' || !domain.length || !domain.every(Number.isFinite)) return unavailable;
                const start = Number(domain[0]);
                const end = Number(domain[domain.length - 1]);
                const low = Math.max(bounds[0], Math.min(start, end));
                const high = Math.min(bounds[1], Math.max(start, end));
                if (low > high) return { applied: false, reason: 'outside' };
                const a = scale(low as D);
                const b = scale(high as D);
                if (a === undefined || b === undefined || !Number.isFinite(a) || !Number.isFinite(b)) return unavailable;
                return { applied: true, pixels: [Math.min(a, b), Math.max(a, b)], clipped: low !== bounds[0] || high !== bounds[1] };
            }

            if (extent.kind !== 'categorical' || !Array.isArray(extent.keys) || !extent.keys.length) return invalid;
            if (typeof scale.bandwidth !== 'function') return unavailable;
            const keys = new Set(extent.keys);
            const indices = domain.flatMap((key, i) => keys.has(String(key)) ? [i] : []);
            if (keys.size !== extent.keys.length || indices.length !== keys.size) return invalid;
            const first = indices[0];
            const last = indices[indices.length - 1];
            if (last - first + 1 !== indices.length) return { applied: false, reason: 'disjoint' };
            const a = scale(domain[first]);
            const b = scale(domain[last]);
            const width = scale.bandwidth();
            if (a === undefined || b === undefined || ![a, b, width].every(Number.isFinite) || width < 0) return unavailable;
            const low = Math.min(a, b);
            const high = Math.max(a, b) + width;
            // SVG hit tests include shared edges. Inset bands slightly to exclude adjacent bins.
            // A point scale has zero bandwidth and needs a visible interval for a single key.
            const inset = width > 0 ? Math.min(0.001, width / 4) : low === high ? -0.5 : 0;
            return { applied: true, pixels: [low + inset, high - inset], clipped: false };
        },
    };
}

/** Validate every requested axis before moving a brush or replacing the selection. */
export function projectBrush({ data, dimension }: DataBrushExtent, axes: ReadonlyMap<string, BrushAxis>): BrushProjection {
    if (!data || (!data.x && !data.y)) return invalid;
    const pixels: BrushExtent['pixels'] = {};
    let clipped = false;
    for (const side of ['x', 'y'] as const) {
        const bounds = data[side];
        if (bounds === undefined) continue;
        if (!bounds) return invalid;
        const axis = axes.get(`${side}:${dimension ?? ''}`);
        if (!axis) return unavailable;
        const result = axis.project(bounds);
        if (!result.applied) return result;
        pixels[side] = result.pixels;
        clipped ||= result.clipped;
    }
    return { applied: true, pixels, clipped };
}
