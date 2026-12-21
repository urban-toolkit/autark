import type { FeatureCollection, Geometry } from 'geojson';
import { valueAtPath } from '@urban-toolkit/autk-core';
import type { Registered } from './registry';
import type { ModelData, ModelFormat } from './serialization';

type Features = FeatureCollection<Geometry | null>['features'];
type State = ModelData<ModelFormat>;
type Translation = NonNullable<Registered['translation']>;

// Only subtract a common offset when the whole column is far from zero.
// In particular, a distant first observation must not erase detail near zero.
function origin(lo: number, hi: number) {
    return lo <= hi && hi - lo < Math.min(Math.abs(lo), Math.abs(hi)) / 2 ? lo : 0;
}

/** A dense collection reader. Subtract in JavaScript before the first f32 conversion. */
export function numericSource(
    features: Features,
    keys: readonly string[],
    translate: boolean,
    target = false,
    learned?: readonly number[],
) {
    const paths = keys.map((key) => (key.startsWith('properties.') ? key : 'properties.' + key));
    const width = keys.length;
    const offsets = new Array<number>(width).fill(0);
    function value(row: number, c: number) {
        const v = valueAtPath(features[row], paths[c]);
        if (typeof v !== 'number' || !Number.isFinite(Math.fround(v)))
            throw new Error(
                target
                    ? 'Expected a finite target at feature ' + row
                    : 'Expected finite numeric ' + keys[c] + ' at feature ' + row,
            );
        return v;
    }
    if (learned) offsets.splice(0, width, ...learned);
    else if (translate) {
        for (let c = 0; c < width; c++) {
            let lo = Infinity,
                hi = -Infinity;
            for (let i = 0; i < features.length; i++) {
                const x = value(i, c);
                lo = Math.min(lo, x);
                hi = Math.max(hi, x);
            }
            offsets[c] = origin(lo, hi);
        }
    }
    function pack(start = 0, rows = features.length) {
        const data = new Float32Array(rows * width);
        for (let r = 0; r < rows; r++)
            for (let c = 0; c < width; c++) {
                const v = value(start + r, c) - offsets[c];
                if (!Number.isFinite(Math.fround(v))) throw new RangeError('Relative value exceeds f32 range.');
                data[r * width + c] = v;
            }
        return data;
    }
    return { offsets, pack };
}

// Replay derives its frame from training state alone, so results do not depend
// on which other queries share the batch. Serialized values stay in source units.
export function trainingOffsets(spec: Translation, data: State, width: number) {
    const mins = new Array<number>(width + 1).fill(Infinity);
    const maxs = mins.map(() => -Infinity);
    visit(spec, data, width, (x, c) => {
        mins[c] = Math.min(mins[c], x);
        maxs[c] = Math.max(maxs[c], x);
        return x;
    });
    return mins.map((lo, c) => origin(lo, maxs[c]));
}

function visit(spec: Translation, data: State, width: number, fn: (x: number, c: number) => number, output?: State) {
    const names = new Set(spec.fields);
    if (spec.response) names.add(spec.response);
    for (const key of names) {
        const values = data[key];
        const response = key === spec.response;
        const targetOnly = response && !spec.fields.includes(key);
        const cols = targetOnly ? 1 : width + Number(response);
        if (!Array.isArray(values) || values.length % cols) throw new Error('Invalid translated field ' + key);
        const out = output ? new Array<number>(values.length) : undefined;
        for (let i = 0; i < values.length; i++) {
            const v = fn(values[i], targetOnly ? width : i % cols);
            if (out) out[i] = v;
        }
        if (output && out) output[key] = out;
    }
}

export function translateState(spec: Translation | undefined, data: State, offsets: readonly number[], sign: 1 | -1) {
    if (!spec || !offsets.some(Boolean)) return data;
    const result = { ...data };
    const width = offsets.length - 1;
    visit(spec, data, width, (x, c) => x + sign * offsets[c], result);
    if (spec.slopes) {
        const slopes = data[spec.slopes] as number[];
        const intercept = data.intercept as number[];
        const delta = slopes.reduce((v, b, j) => v - b * offsets[j], offsets[width]);
        result.intercept = [intercept[0] + sign * delta];
    }
    return result;
}
