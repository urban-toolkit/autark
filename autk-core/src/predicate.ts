import type { AutkId } from './feature-identity';

type FieldTypes = { number: number; string: string; boolean: boolean };
type Kind = keyof FieldTypes;
type Scalar = FieldTypes[Kind];
type Bound = 'open' | 'closed';
type NullPolicy = 'sql' | 'false-at-leaf';

/** Portable filter data. Session IDs are valid only for the originating population. */
export type Filter = Readonly<
    | { op: 'ids'; values: readonly AutkId[] }
    | { op: '==' | '!='; field: string; value: Scalar }
    | { op: '<' | '<=' | '>' | '>='; field: string; value: number }
    | { op: 'range'; field: string; min?: number; max?: number; lower?: Bound; upper?: Bound }
    | { op: 'in' | 'not-in'; field: string; values: readonly (string | number)[] }
    | { op: 'is-null' | 'is-not-null'; field: string }
    | { op: 'and' | 'or'; terms: readonly Filter[] }
    | { op: 'not'; term: Filter }
>;

/** A validated snapshot of the expression, referenced field types, and comparison policy. */
export interface ParsedFilter {
    readonly expression: Filter;
    readonly fields: Readonly<Record<string, Kind>>;
    readonly nulls: NullPolicy;
    readonly usesIds: boolean;
}

type Row = { read: (field: string) => unknown; autkId?: AutkId };
type Truth = boolean | null;
const maxDepth = 64;
const maxNodes = 4096;
const maxValues = 1_000_000;

function fail(path: string, reason: string): never {
    throw new TypeError(`Invalid filter at ${path}: ${reason}`);
}

function own(obj: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function isId(value: unknown): value is AutkId {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function scalar<K extends Kind>(value: unknown, kind: K, path: string): FieldTypes[K] {
    if (typeof value !== kind || (kind === 'number' && !Number.isFinite(value))) {
        fail(path, `expected ${kind === 'number' ? 'finite number' : kind}`);
    }
    return value as FieldTypes[K];
}

function bound(value: unknown, path: string): Bound {
    if (value === 'open' || value === 'closed') return value;
    return fail(path, 'expected open or closed');
}

/** Validate decoded data once before evaluating many records. Only own schema fields are allowed.
 * The root counts as one of 64 levels. A tree can contain 4,096 nodes and 1,000,000 literals.
 * Pass an explicit missing-value policy. Revalidate serialized expressions on receipt.
 */
export function parseFilter(
    input: unknown,
    fields: Readonly<Record<string, Kind>>,
    { nulls }: { nulls: NullPolicy },
): ParsedFilter {
    if (nulls !== 'sql' && nulls !== 'false-at-leaf') fail('nulls', 'unknown policy');
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) fail('fields', 'expected a schema');
    const referenced: Record<string, Kind> = Object.create(null);
    let nodes = 0;
    let values = 0;
    let usesIds = false;

    function count(n: number, path: string) {
        values += n;
        if (values > maxValues) fail(path, 'too many literal values');
    }

    function visit(input: unknown, path: string, depth: number): Filter {
        if (depth > maxDepth) fail(path, 'maximum depth exceeded');
        if (++nodes > maxNodes) fail(path, 'too many nodes');
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail(path, 'expected a filter object');
        const node = input as Record<string, unknown>;
        const get = (key: string) => own(node, key) ? node[key] : undefined;
        const op = get('op');
        function check(...keys: string[]) {
            for (const key of Object.keys(node)) {
                if (key !== 'op' && !keys.includes(key)) fail(`${path}.${key}`, 'unexpected property');
            }
        }

        if (op === 'and' || op === 'or') {
            check('terms');
            const terms = get('terms');
            if (!Array.isArray(terms) || !terms.length) fail(path + '.terms', 'expected a nonempty array');
            if (terms.length > maxNodes - nodes) fail(path + '.terms', 'too many nodes');
            const children: Filter[] = [];
            for (let i = 0; i < terms.length; i++) {
                children.push(visit(terms[i], `${path}.terms[${i}]`, depth + 1));
            }
            return Object.freeze({ op, terms: Object.freeze(children) });
        }
        if (op === 'not') {
            check('term');
            return Object.freeze({ op, term: visit(get('term'), path + '.term', depth + 1) });
        }
        if (op === 'ids') {
            check('values');
            usesIds = true;
            const ids = get('values');
            if (!Array.isArray(ids)) fail(path + '.values', 'expected an ID array');
            count(ids.length, path + '.values');
            const copy: AutkId[] = [];
            for (let i = 0; i < ids.length; i++) {
                const id: unknown = ids[i];
                if (!isId(id)) fail(`${path}.values[${i}]`, 'invalid autkId');
                copy.push(id);
            }
            return Object.freeze({ op, values: Object.freeze(copy) });
        }

        if (typeof op !== 'string') fail(path + '.op', 'expected an operator');
        const field = get('field');
        if (typeof field !== 'string' || !field || !own(fields, field)) fail(path + '.field', 'unknown field');
        const kind = fields[field];
        if (kind !== 'number' && kind !== 'string' && kind !== 'boolean') fail(path + '.field', 'invalid field type');
        referenced[field] = kind;
        switch (op) {
            case 'is-null': case 'is-not-null':
                check('field');
                return Object.freeze({ op, field });
            case '==': case '!=':
                check('field', 'value');
                count(1, path);
                return Object.freeze({ op, field, value: scalar(get('value'), kind, path + '.value') });
            case '<': case '<=': case '>': case '>=':
                check('field', 'value');
                if (kind !== 'number') fail(path + '.field', 'expected a numeric field');
                count(1, path);
                return Object.freeze({ op, field, value: scalar(get('value'), kind, path + '.value') });
            case 'range': {
                check('field', 'min', 'max', 'lower', 'upper');
                if (kind !== 'number') fail(path + '.field', 'expected a numeric field');
                const hasMin = own(node, 'min'), hasMax = own(node, 'max');
                if (!hasMin && !hasMax) fail(path, 'range requires at least one bound');
                if (!hasMin && own(node, 'lower')) fail(path + '.lower', 'missing min');
                if (!hasMax && own(node, 'upper')) fail(path + '.upper', 'missing max');
                count(Number(hasMin) + Number(hasMax), path);
                const min = hasMin ? scalar(node.min, kind, path + '.min') : undefined;
                const max = hasMax ? scalar(node.max, kind, path + '.max') : undefined;
                if (min !== undefined && max !== undefined && min > max) fail(path, 'reversed bounds');
                return Object.freeze({
                    op, field,
                    ...(hasMin && { min, lower: own(node, 'lower') ? bound(node.lower, path + '.lower') : 'closed' as const }),
                    ...(hasMax && { max, upper: own(node, 'upper') ? bound(node.upper, path + '.upper') : 'closed' as const }),
                });
            }
            case 'in': case 'not-in': {
                check('field', 'values');
                if (kind === 'boolean') fail(path + '.field', 'expected a number or string field');
                const list = get('values');
                if (!Array.isArray(list) || !list.length) fail(path + '.values', 'expected a nonempty array');
                count(list.length, path + '.values');
                const copy: (number | string)[] = [];
                for (let i = 0; i < list.length; i++) {
                    copy.push(scalar(list[i], kind, `${path}.values[${i}]`));
                }
                return Object.freeze({ op, field, values: Object.freeze(copy) });
            }
            default: return fail(path + '.op', 'unknown operator');
        }
    }

    const expression = visit(input, '$', 1);
    return Object.freeze({ expression, fields: Object.freeze(referenced), nulls, usesIds });
}

// Index immutable lists lazily so repeated row tests do not rescan a large selection.
const indexes = new WeakMap<readonly unknown[], ReadonlySet<unknown>>();

function contains(list: readonly unknown[], value: unknown): boolean {
    let index = indexes.get(list);
    if (!index) {
        index = new Set(list);
        indexes.set(list, index);
    }
    return index.has(value);
}

function test(node: Filter, filter: ParsedFilter, row: Row): Truth {
    switch (node.op) {
        case 'ids': return contains(node.values, row.autkId);
        case 'not': {
            const result = test(node.term, filter, row);
            return result === null ? null : !result;
        }
        case 'and': case 'or': {
            const decisive = node.op === 'or';
            let result: Truth = !decisive;
            for (const term of node.terms) {
                const truth = test(term, filter, row);
                if (truth === decisive) return decisive;
                if (truth === null) result = null;
            }
            return result;
        }
    }

    const raw = row.read(node.field);
    if (raw === null || raw === undefined) {
        if (node.op === 'is-null') return true;
        if (node.op === 'is-not-null') return false;
        return filter.nulls === 'sql' ? null : false;
    }
    const value = scalar(raw, filter.fields[node.field], node.field);
    switch (node.op) {
        case 'is-null': return false;
        case 'is-not-null': return true;
        case '==': return value === node.value;
        case '!=': return value !== node.value;
        case 'in': return contains(node.values, value);
        case 'not-in': return !contains(node.values, value);
    }
    // Only numeric operators remain after the scalar cases above.
    if (typeof value !== 'number') fail(node.field, 'expected a numeric field');
    switch (node.op) {
        case '<': return value < node.value;
        case '<=': return value <= node.value;
        case '>': return value > node.value;
        case '>=': return value >= node.value;
        case 'range': {
            return (node.min === undefined || (node.lower === 'open' ? value > node.min : value >= node.min))
                && (node.max === undefined || (node.upper === 'open' ? value < node.max : value <= node.max));
        }
    }
}

/** Evaluate one record. Keep only true at the selection boundary.
 * A null result represents SQL unknown. A missing identity binding is always an error.
 */
export function evaluateFilter(filter: ParsedFilter, row: Row): Truth {
    if (filter.usesIds && !isId(row.autkId)) fail('row.autkId', 'expected a session ID');
    return test(filter.expression, filter, row);
}
