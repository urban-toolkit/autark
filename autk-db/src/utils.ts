import { resolveCrsDefinition, type BoundingBox } from '@urban-toolkit/autk-core';
import { Column } from './interfaces';

/** Quotes one DuckDB identifier, preserving embedded quotes and preventing additional statements. */
export function quoteSqlIdentifier(identifier: string): string {
  if (typeof identifier !== 'string' || identifier.length === 0 || identifier.includes('\0')) {
    throw new Error('SQL identifier must be a nonempty string without NUL characters.');
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** Quotes a DuckDB string literal without allowing a quote to terminate it. */
export function quoteSqlLiteral(value: string): string {
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('SQL literal must be a string without NUL characters.');
  return `'${value.replace(/'/g, "''")}'`;
}

/** Only expand registered aliases at the SQL boundary. Metadata keeps the caller's CRS name. */
export function sqlCrs(crs: string): string {
  // DuckDB already recognizes the built-in World Mercator definition.
  return quoteSqlLiteral(crs === 'EPSG:3395' ? crs : resolveCrsDefinition(crs));
}

/** Qualifies separate schema/table components; dots in either name remain literal. */
export function qualifySqlTable(workspace: string, table: string): string {
  return `${quoteSqlIdentifier(workspace)}.${quoteSqlIdentifier(table)}`;
}

/** Rejects numeric strings, nonfinite values, and objects before SQL interpolation. */
export function sqlNumber(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('SQL numeric value must be a finite number.');
  return value;
}

/** Builds an envelope only from validated numeric coordinates. */
export function sqlEnvelope(box: BoundingBox): string {
  return `ST_MakeEnvelope(${sqlNumber(box.minLon)}, ${sqlNumber(box.minLat)}, ${sqlNumber(box.maxLon)}, ${sqlNumber(box.maxLat)})`;
}

/**
 * Internal shape of one row returned by DuckDB `DESCRIBE` queries.
 *
 * Mirrors DuckDB column metadata before it is normalized to the public `Column` format.
 */
type DuckDbTableDescriptionColumn = {
  /** Raw DuckDB column name field. */
  column_name: string;
  /** Raw DuckDB column type field. */
  column_type: string;
};

/**
 * Converts DuckDB `DESCRIBE` rows into public `Column` metadata.
 *
 * Keeps the schema shape stable for callers that consume table definitions.
 *
 * @param tableDescribeResponse - Array of `{ column_name, column_type }` rows from DuckDB.
 * @returns Array of normalized `{ name, type }` column descriptors.
 * @throws Never throws.
 * @example
 * const columns = getColumnsFromDuckDbTableDescribe([
 *   { column_name: 'height', column_type: 'DOUBLE' },
 * ]);
 * console.log(columns[0]); // { name: 'height', type: 'DOUBLE' }
 */
export function getColumnsFromDuckDbTableDescribe(
  tableDescribeResponse: Array<DuckDbTableDescriptionColumn>,
): Array<Column> {
  return tableDescribeResponse.map((column: DuckDbTableDescriptionColumn) => {
    return {
      name: column.column_name,
      type: column.column_type,
    };
  });
}

/**
 * Converts DuckDB-Wasm and Arrow values into plain JavaScript data.
 *
 * Recurses through arrays, objects, and `toJSON()` wrappers so results can be safely logged or serialized.
 *
 * @param value - Value returned by DuckDB-Wasm or Apache Arrow.
 * @returns A plain JavaScript representation of `value` with nested wrappers removed.
 * @throws Never throws. Invalid JSON-like strings are returned unchanged.
 * @example
 * const value = toPlain({
 *   toJSON: () => ({ tags: ['"secondary"', 2] }),
 * });
 * console.log(value); // { tags: ['secondary', 2] }
 */
export function toPlain<T = unknown>(value: T): T {
  if (typeof value === 'bigint') {
    return (value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER)
      ? Number(value)
      : value.toString()) as unknown as T;
  }

  if (value === null || typeof value !== 'object') {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        try {
          return JSON.parse(trimmed) as unknown as T;
        } catch {
          /* ignore parse errors and fall through */
        }
      }
    }
    return value;
  }

  const maybeJsonifiable = value as unknown as { toJSON?: () => unknown };
  if (typeof maybeJsonifiable.toJSON === 'function') {
    return toPlain(maybeJsonifiable.toJSON()) as T;
  }

  if (Array.isArray(value)) {
    return value.map((v) => toPlain(v)) as unknown as T;
  }

  const plainObj = Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, toPlain(v)]),
  );
  return plainObj as T;
}

/** Arrow's type id for DECIMAL columns (`Type.Decimal`). */
const ARROW_DECIMAL_TYPE_ID = 7;

/** The part of an Arrow query result that {@link rowsToPlain} reads. */
interface ArrowRows {
  schema: { fields: ReadonlyArray<{ name: string; type: { typeId: number; scale?: number } }> };
  toArray(): Array<{ toJSON(): Record<string, unknown> } & Record<string, unknown>>;
}

/**
 * Places the decimal point in the unscaled digits Arrow holds for a DECIMAL value.
 *
 * @param unscaled - Unscaled integer digits, optionally signed (`"-12345"`).
 * @param scale - Number of digits after the decimal point.
 * @returns The value as a number.
 */
function decimalToNumber(unscaled: string, scale: number): number {
  if (scale <= 0) return Number(unscaled) * 10 ** -scale;
  const negative = unscaled.startsWith('-');
  const digits = (negative ? unscaled.slice(1) : unscaled).padStart(scale + 1, '0');
  const cut = digits.length - scale;
  return Number(`${negative ? '-' : ''}${digits.slice(0, cut)}.${digits.slice(cut)}`);
}

/**
 * Converts the rows of a DuckDB-Wasm query result into plain JavaScript objects.
 *
 * Like {@link toPlain} on each row, and additionally returns top-level DECIMAL columns as numbers. Arrow holds a
 * DECIMAL as unscaled integer digits and keeps the scale in the schema, so without this step `SELECT 2.5` reads as
 * `"25"`. As with any JavaScript number, a DECIMAL of more than about 15 significant digits is rounded.
 *
 * @param result - Arrow table returned by `conn.query()`.
 * @returns One plain object per row.
 * @throws Never throws.
 * @example
 * const rows = rowsToPlain(await conn.query('SELECT 2.5 AS x'));
 * console.log(rows); // [{ x: 2.5 }]
 */
export function rowsToPlain(result: ArrowRows): Array<Record<string, unknown>> {
  const decimals = result.schema.fields.filter((field) => field.type.typeId === ARROW_DECIMAL_TYPE_ID);
  return result.toArray().map((row) => {
    const plain = toPlain(row.toJSON());
    for (const field of decimals) {
      const value = row[field.name];
      if (value !== null && value !== undefined) plain[field.name] = decimalToNumber(String(value), field.type.scale ?? 0);
    }
    return plain;
  });
}

/**
 * Quotes a key for a DuckDB JSONPath, as in `$."key"`.
 *
 * DuckDB reads a bare key that starts with `$` as a JSONPath and one that starts with `/` as a JSON pointer, so the key
 * is always quoted. Inside the quotes DuckDB decodes only `\"` and `\\`, so only `"` and `\` are escaped: the `\t`,
 * `\n` and `\u0007` that `JSON.stringify` writes for control characters would not match the stored key.
 * A caller that puts the path in a SQL string literal still doubles its `'`.
 *
 * @param key - Raw key, as stored in the JSON.
 * @returns The key in double quotes, with `"` and `\` escaped.
 * @throws Never throws.
 * @example
 * const path = `$.${quoteJsonPathKey('$id')}`; // $."$id"
 */
export function quoteJsonPathKey(key: string): string {
  return `"${key.replace(/["\\]/g, '\\$&')}"`;
}
