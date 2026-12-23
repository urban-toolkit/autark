import { parseFilter, type Filter, type ParsedFilter } from '@urban-toolkit/autk-core';
import { quoteSqlIdentifier, quoteSqlLiteral, sqlNumber } from './utils';

type Kind = ParsedFilter['fields'][string];
type BindField = (field: string, kind: Kind) => string;

function literal(value: string | number | boolean): string {
  if (typeof value === 'string') return quoteSqlLiteral(value);
  if (typeof value === 'number') return String(sqlNumber(value));
  return value ? 'TRUE' : 'FALSE';
}

// DuckDB can coerce text to numbers during comparison. Enforce the declared
// scalar type first so category codes such as "09" retain their spelling.
export function typedColumn(column: string, kind: Kind): string {
  const name = quoteSqlIdentifier(column);
  const type = `typeof(${name})`;
  const valid = kind === 'number'
    ? `(${type} IN ('TINYINT','SMALLINT','INTEGER','BIGINT','HUGEINT','UTINYINT','USMALLINT','UINTEGER','UBIGINT','UHUGEINT','FLOAT','DOUBLE') OR ${type} LIKE 'DECIMAL%')`
    : `${type} = '${kind === 'boolean' ? 'BOOLEAN' : 'VARCHAR'}'`;
  return typedValue(name, kind, valid);
}

/** Enforce the same finite, typed scalar domain as Core, allowing missing data. */
export function typedValue(value: string, kind: Kind, valid: string): string {
  const type = kind === 'number' ? 'DOUBLE' : kind === 'boolean' ? 'BOOLEAN' : 'VARCHAR';
  const cast = `CAST(${value} AS ${type})`;
  const finite = kind === 'number' ? ` AND isfinite(${cast})` : '';
  return `(CASE WHEN ${value} IS NULL THEN NULL WHEN (${valid})${finite} THEN ${cast} ELSE error('Expected filter field of type ${kind}') END)`;
}

function identity(values: readonly number[], id?: string): string {
  if (id === undefined) throw new TypeError('An ids filter requires a session ID column');
  if (!values.length) return 'FALSE';
  // A single list literal avoids parsing thousands of individual expressions.
  const list = values.join(',');
  const right = values.length < 512 ? list : `SELECT unnest('[${list}]'::BIGINT[])`;
  return `(${id} IN (${right}))`;
}

/** Internal compiler. Only DB-owned binders may supply SQL expressions. */
export function compileFilter(input: ParsedFilter, bind: BindField, idExpression?: string): string {
  // Revalidate at the SQL boundary, including objects from JS or serialized state.
  const filter = parseFilter(input.expression, input.fields, { nulls: input.nulls });
  function leaf(sql: string): string {
    return filter.nulls === 'sql' ? `(${sql})` : `coalesce((${sql}), FALSE)`;
  }
  function visit(node: Filter): string {
    switch (node.op) {
      case 'ids': return identity(node.values, idExpression);
      case 'and': case 'or': return `(${node.terms.map(visit).join(node.op === 'and' ? ' AND ' : ' OR ')})`;
      case 'not': return `(NOT ${visit(node.term)})`;
    }
    const field = bind(node.field, filter.fields[node.field]);
    switch (node.op) {
      case 'is-null': return `(${field} IS NULL)`;
      case 'is-not-null': return `(${field} IS NOT NULL)`;
      case 'in': case 'not-in':
        return leaf(`${field} ${node.op === 'in' ? 'IN' : 'NOT IN'} (${node.values.map(literal).join(', ')})`);
      case 'range': {
        if (node.min !== undefined && node.max !== undefined && node.lower === 'closed' && node.upper === 'closed') {
          return leaf(`${field} BETWEEN ${literal(node.min)} AND ${literal(node.max)}`);
        }
        const bounds: string[] = [];
        if (node.min !== undefined) bounds.push(`${field} ${node.lower === 'open' ? '>' : '>='} ${literal(node.min)}`);
        if (node.max !== undefined) bounds.push(`${field} ${node.upper === 'open' ? '<' : '<='} ${literal(node.max)}`);
        return leaf(bounds.join(' AND '));
      }
      case '==': case '!=': case '<': case '<=': case '>': case '>=':
        return leaf(`${field} ${node.op === '==' ? '=' : node.op} ${literal(node.value)}`);
    }
  }
  return visit(filter.expression);
}

/**
 * Compile a Core filter to a DuckDB condition without a WHERE keyword.
 * Supply trusted logical-field to column-name bindings. A dotted name is one
 * identifier. Project derived values first. For identity leaves, bind a session
 * ID column from the same population separately from attribute columns.
 */
export function filterSql(
  filter: ParsedFilter,
  columns: Readonly<Record<string, string>>,
  options: { idColumn?: string } = {},
): string {
  let id: string | undefined;
  if (options.idColumn !== undefined) {
    const name = quoteSqlIdentifier(options.idColumn);
    id = `(CASE WHEN typeof(${name}) IN ('TINYINT','SMALLINT','INTEGER','BIGINT','HUGEINT','UTINYINT','USMALLINT','UINTEGER','UBIGINT','UHUGEINT')
      AND ${name} BETWEEN 0 AND ${Number.MAX_SAFE_INTEGER} THEN ${name} ELSE error('Invalid session ID') END)`;
  }
  return compileFilter(filter, (field, kind) => {
    if (!Object.prototype.hasOwnProperty.call(columns, field)) throw new TypeError(`Missing filter column for ${field}`);
    return typedColumn(columns[field], kind);
  }, id);
}
