import { describe, expect, it } from 'vitest';
import { ensureAutkIds, type AutkId } from '../../../../src/feature-identity';
import { evaluateFilter, parseFilter, type ParsedFilter } from '../../../../src/predicate';
import { valueAtPath } from '../../../../src/utils-data';

const fields = { area: 'number', use: 'string', active: 'boolean' } as const;
const sql = { nulls: 'sql' } as const;
const leaf = { nulls: 'false-at-leaf' } as const;
const area = { op: 'range', field: 'area', min: 2000, max: 5000 };
const use = { op: 'in', field: 'use', values: ['09'] };
const not = (term: unknown) => ({ op: 'not', term });
const lots = [
    ['A', 2500, '01'], ['B', 8000, '01'], ['C', 3000, null],
    ['D', 5000, '09'], ['E', null, '01'], ['F', 2000, '02'],
] as const;
const question = { op: 'and', terms: [area, not(use)] };

function evaluate(filter: ParsedFilter, row: Record<string, unknown>, autkId?: AutkId) {
    return evaluateFilter(filter, { read: key => row[key], autkId });
}

describe('typed predicates', () => {
    it.each([
        [sql, [true, false, null, false, null, true], ['A', 'F']],
        [leaf, [true, false, true, false, false, true], ['A', 'C', 'F']],
    ] as const)('reproduces the six-lot reference under %j', (options, expected, keys) => {
        const filter = parseFilter(question, fields, options);
        const results = lots.map(([, area, use]) => evaluate(filter, { area, use }));
        expect(results).toEqual(expected);
        expect(lots.filter((_, i) => results[i] === true).map(([id]) => id)).toEqual(keys);
    });

    it('replays the Chronicles saved category or scatter rectangle fixture', () => {
        const expression = { op: 'or', terms: [
            { op: 'in', field: 'bldgclass', values: ["A'1", 'B2'] },
            { op: 'and', terms: [
                { op: 'range', field: 'lotarea', min: 100.25, max: 200.75 },
                { op: 'range', field: 'assesstot', min: 50, max: 100.25 },
            ] },
        ] };
        const filter = parseFilter(JSON.parse(JSON.stringify(expression)), {
            bldgclass: 'string', lotarea: 'number', assesstot: 'number',
        }, leaf);
        expect(evaluate(filter, { bldgclass: "A'1" })).toBe(true);
        expect(evaluate(filter, { lotarea: 100.25, assesstot: 100.25 })).toBe(true);
        expect(evaluate(filter, { lotarea: 200.75, assesstot: null })).toBe(false);
    });

    it('preserves all nine pairs for each logical operator and double negation', () => {
        const terms = ['a', 'b'].map(field => ({ op: '==', field, value: true }));
        const schema = { a: 'boolean', b: 'boolean' } as const;
        const states = [true, false, null];
        for (const options of [sql, leaf]) {
            const and = parseFilter({ op: 'and', terms }, schema, options);
            const or = parseFilter({ op: 'or', terms }, schema, options);
            const twice = parseFilter(not(not(terms[0])), schema, options);
            for (const a of states) for (const b of states) {
                const pair = [a, b].map(v => options === sql ? v : v ?? false);
                expect(evaluate(and, { a, b })).toBe(pair.includes(false) ? false : pair.includes(null) ? null : true);
                expect(evaluate(or, { a, b })).toBe(pair.includes(true) ? true : pair.includes(null) ? null : false);
                expect(evaluate(twice, { a, b })).toBe(pair[0]);
            }
        }
    });

    it('distinguishes a negative leaf from negating a missing comparison', () => {
        for (const row of [{}, { use: null }]) {
            for (const options of [sql, leaf]) {
                const run = (input: unknown) => evaluate(parseFilter(input, fields, options), row);
                expect(run({ op: 'is-null', field: 'use' })).toBe(true);
                expect(run({ op: 'is-not-null', field: 'use' })).toBe(false);
                expect(run({ ...use, op: 'not-in' })).toBe(options === sql ? null : false);
                expect(run(not(use))).toBe(options === sql ? null : true);
                expect(run({ op: '!=', field: 'use', value: '09' })).toBe(options === sql ? null : false);
            }
        }
    });

    it('preserves types, spelling, quotes, and zero', () => {
        const run = (input: unknown, row: Record<string, unknown>) => evaluate(parseFilter(input, fields, sql), row);
        expect(run(use, { use: '9' })).toBe(false);
        expect(run({ ...use, values: ["A'1"] }, { use: "A'1" })).toBe(true);
        expect(run({ op: '!=', field: 'active', value: true }, { active: false })).toBe(true);
        expect(run({ op: 'not-in', field: 'area', values: [1, 2] }, { area: 0 })).toBe(true);
        expect(run({ op: 'is-not-null', field: 'area' }, { area: 0 })).toBe(true);
        for (const [op, expected] of Object.entries({ '>': false, '>=': true, '<': false, '<=': true, '==': true, '!=': false })) {
            expect(run({ op, field: 'area', value: 0 }, { area: 0 })).toBe(expected);
        }
        for (const value of [NaN, Infinity, '2500', false, {}]) {
            expect(() => run(area, { area: value })).toThrow(/area/);
        }
    });

    it('tests independent endpoints and one-sided or empty intervals', () => {
        const run = (bounds: object) => {
            const filter = parseFilter({ op: 'range', field: 'area', ...bounds }, fields, sql);
            return [-1, 0, 1].filter(area => evaluate(filter, { area }));
        };
        expect(run({ min: 0 })).toEqual([0, 1]);
        expect(run({ max: 0, upper: 'open' })).toEqual([-1]);
        expect(run({ min: -1, lower: 'open', max: 1, upper: 'open' })).toEqual([0]);
        expect(run({ min: 0, max: 0 })).toEqual([0]);
        expect(run({ min: 0, lower: 'open', max: 0 })).toEqual([]);
    });

    it('lets the caller bind nested properties and literal dotted keys', () => {
        const field = 'compute.score';
        const filter = parseFilter({ op: '>', field, value: 0 }, { [field]: 'number' }, sql);
        const row = { compute: { score: 1 }, [field]: -1 };
        expect(evaluateFilter(filter, { read: key => valueAtPath(row, key) })).toBe(true);
        expect(evaluate(filter, row)).toBe(false);
    });
});

describe('session identities', () => {
    it('retains IDs, references and order in a reordered subset with mixed criteria', () => {
        const features = [15, 0, 25].map(autkId => Object.freeze({
            type: 'Feature' as const, geometry: null, properties: { area: autkId === 25 ? 7000 : 2500 }, autkId,
        }));
        const input = ensureAutkIds({ type: 'FeatureCollection', features });
        const filter = parseFilter({ op: 'and', terms: [{ op: 'ids', values: [0, 0, 15, 25] }, area] }, fields, sql);
        const matches = input.features.filter(f => evaluate(filter, f.properties, f.autkId) === true);
        expect(matches.map(f => f.autkId)).toEqual([15, 0]);
        expect(matches[0]).toBe(features[0]);
        expect(matches[1]).toBe(features[1]);
    });

    it('requires a valid binding even for empty IDs or a short-circuited branch', () => {
        const empty = { op: 'ids', values: [] };
        const filter = parseFilter({ op: 'or', terms: [area, empty] }, fields, sql);
        expect(evaluate(filter, { area: 2500 }, 0 as AutkId)).toBe(true);
        expect(evaluate(filter, { area: 5 }, 0 as AutkId)).toBe(false);
        for (const id of [undefined, -1, 1.5, '0', Number.MAX_SAFE_INTEGER + 1]) {
            expect(() => evaluate(filter, { area: 2500 }, id as AutkId)).toThrow(/autkId/);
            expect(() => parseFilter({ op: 'ids', values: [id] }, {}, sql)).toThrow(/values\[0\]/);
        }
    });
});

describe('decoding and limits', () => {
    it('copies and freezes a serializable expression and referenced fields', () => {
        const input = structuredClone(question);
        const schema = { ...fields };
        const filter = parseFilter(input, schema, sql);
        input.terms.length = 0;
        Object.assign(schema, { use: 'number' });
        expect(filter.fields).toEqual({ use: 'string', area: 'number' });
        expect(evaluate(filter, { area: 2500, use: '01' })).toBe(true);
        expect(parseFilter(JSON.parse(JSON.stringify(filter.expression)), fields, sql)).toEqual(filter);
        function checkFrozen(value: unknown) {
            if (value && typeof value === 'object') {
                expect(Object.isFrozen(value)).toBe(true);
                Object.values(value).forEach(checkFrozen);
            }
        }
        checkFrozen(filter);
    });

    it('rejects malformed input at the offending path, even inside an unused branch', () => {
        for (const bad of [
            null, [], {}, { op: 'or', terms: [] }, { op: 'not' }, { ...use, values: [] },
            { ...use, values: [null] }, { ...use, values: [9] }, { ...use, field: 'active' },
            { ...area, min: 6000 }, { ...area, max: NaN }, { ...area, min: '0' }, { ...area, upper: false },
            { op: 'range', field: 'area' }, { op: 'range', field: 'area', min: 0, upper: 'open' },
            { op: '<', field: 'use', value: 2 }, { ...area, field: 'constructor' },
            { ...area, extra: 'SQL' }, { ...area, op: 'unknown' }, { ...use, values: Array(1) },
        ]) {
            expect(() => parseFilter({ op: 'or', terms: [area, bad] }, fields, sql)).toThrow(/\$\.terms\[1\]/);
        }
        expect(() => parseFilter(area, Object.create(fields), sql)).toThrow(/field/);
        expect(() => parseFilter(area, fields, { nulls: 'other' } as never)).toThrow(/nulls/);
    });

    it('bounds depth, total nodes and aggregate literal count', () => {
        let tree: unknown = area;
        for (let i = 1; i < 64; i++) tree = not(tree);
        expect(() => parseFilter(tree, fields, sql)).not.toThrow();
        expect(() => parseFilter(not(tree), fields, sql)).toThrow(/depth/);
        const terms = Array(4095).fill(area);
        expect(() => parseFilter({ op: 'and', terms }, fields, sql)).not.toThrow();
        expect(() => parseFilter({ op: 'and', terms: [...terms, area] }, fields, sql)).toThrow(/nodes/);
        const ids = { op: 'ids', values: Array(1_000_000).fill(0) };
        expect(() => parseFilter(ids, {}, sql)).not.toThrow();
        expect(() => parseFilter({ op: 'or', terms: [use, ids] }, fields, sql)).toThrow(/literal/);
    });
});
