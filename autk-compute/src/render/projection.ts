export type Vector3 = readonly [number, number, number];
export type DirectionSampling =
    | { type: 'directions'; directions: readonly Vector3[] }
    | { type: 'directional-interval'; start: Vector3; end: Vector3; samples: number };

function dot(a: Vector3, b: Vector3) {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function unit(a: Vector3): Vector3 {
    const length = Math.hypot(...a);
    if (a.length !== 3 || !Number.isFinite(length) || !length) throw new Error('Expected a finite nonzero direction.');
    return [a[0] / length, a[1] / length, a[2] / length];
}
function basis(axis: Vector3): [Vector3, Vector3] {
    const right: Vector3 = Math.hypot(axis[0], axis[1]) < 1e-12 ? [1, 0, 0] : unit([-axis[1], axis[0], 0]);
    return [right, [-axis[2] * right[1], axis[2] * right[0], axis[0] * right[1] - axis[1] * right[0]]];
}

/** Project onto a fixed plane perpendicular to the first direction. */
function shear(v: Vector3, axis: Vector3, d: Vector3): Vector3 {
    const amount = dot(v, d) / dot(axis, d);
    return [v[0] - axis[0] * amount, v[1] - axis[1] * amount, v[2] - axis[2] * amount];
}

function bounds(points: Float32Array, stride: number, axis: Vector3) {
    let low = Infinity,
        high = -Infinity;
    for (let i = 0; i < points.length; i += stride) {
        const value = points[i] * axis[0] + points[i + 1] * axis[1] + points[i + 2] * axis[2];
        low = Math.min(low, value);
        high = Math.max(high, value);
    }
    return [low, high];
}

/** Explicit views have independent fits. Interval slices share one plane and endpoint bounds. */
export function projections(
    sampling: DirectionSampling,
    vertices: Float32Array,
    points: Float32Array,
    resolution: number,
    bias: number,
) {
    const count = sampling.type === 'directions' ? sampling.directions.length : sampling.samples;
    if (!Number.isSafeInteger(count) || count < 1 || count > 0xffffffff) throw new Error('Invalid sample count.');
    const first = sampling.type === 'directional-interval' ? unit(sampling.start) : undefined;
    const last = sampling.type === 'directional-interval' ? unit(sampling.end) : undefined;
    const angle = first && last ? Math.acos(Math.min(1, Math.max(-1, dot(first, last)))) : 0;
    if (angle >= Math.PI / 2 - 1e-6) throw new Error('Split directional intervals spanning 90 degrees or more.');
    function fit(v: Vector3, w: Vector3) {
        const [a, b] = bounds(points, 8, v),
            [c, d] = v === w ? [a, b] : bounds(points, 8, w);
        const min = Math.min(a, c),
            max = Math.max(b, d);
        return [(min + max) / 2, (2 * (resolution - 2)) / (resolution * Math.max(max - min, 0.01))];
    }
    const axes = first && basis(first);
    const ends = axes && axes.map((v) => shear(v, first!, last!));
    const fits = axes && axes.map((v, i) => fit(v, ends![i]));
    const views = sampling.type === 'directions' ? sampling.directions.map(unit) : undefined;
    function slice(offset: number, length: number) {
        const out = new Float32Array(length * 16);
        for (let j = 0; j < length; j++) {
            // Endpoint-inclusive angular spacing. Interpolate projected positions by the tangent ratio.
            const theta = count === 1 ? 0 : (angle * (offset + j)) / (count - 1);
            const t = angle < 1e-10 ? 0 : Math.tan(theta) / Math.tan(angle);
            const interpolate = (a: Vector3, b: Vector3): Vector3 => [
                a[0] + t * (b[0] - a[0]),
                a[1] + t * (b[1] - a[1]),
                a[2] + t * (b[2] - a[2]),
            ];
            const dir = views
                ? views[offset + j]
                : unit(interpolate(first!, last!.map((x) => x / Math.cos(angle)) as [number, number, number]));
            const [r, u] = axes ? [interpolate(axes[0], ends![0]), interpolate(axes[1], ends![1])] : basis(dir);
            const [cx, sx] = fits ? fits[0] : fit(r, r),
                [cy, sy] = fits ? fits[1] : fit(u, u);
            const [a, b] = bounds(points, 8, dir),
                [c, d] = vertices.length ? bounds(vertices, 3, dir) : [a, b];
            const top = Math.max(b, d),
                range = Math.max(top - Math.min(a, c), 0.01);
            out.set([...r, cx, ...u, cy, ...dir, top, sx, sy, 1 / range, bias / range], j * 16);
        }
        if (!out.every(Number.isFinite)) throw new Error('Projection exceeds f32 bounds.');
        return out;
    }
    return { count, slice };
}
