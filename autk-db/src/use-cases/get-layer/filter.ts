import type { ParsedFilter } from '@urban-toolkit/autk-core';
import { AUTK_ID_COLUMN } from '../../consts';
import type { ExportableTable } from '../../interfaces';
import { compileFilter, typedColumn, typedValue } from '../../predicate-sql';
import { quoteJsonPathKey, quoteSqlIdentifier, quoteSqlLiteral } from '../../utils';
import { propertyColumns } from './queries';

// Match Core valueAtPath: prefer a complete nested path, then try literal
// dotted suffixes. JSON null is present and must not fall through to another key.
function property(field: string): string {
  const keys = field.split('.');
  if (keys.length > 64) throw new TypeError('Filter property path exceeds 64 levels');
  const extract = (parts: string[]) => {
    const path = '$.' + parts.map(quoteJsonPathKey).join('.');
    return `json_extract(properties, ${quoteSqlLiteral(path)})`;
  };
  const paths = [extract(keys)];
  for (let i = 0; i < keys.length - 1; i++) {
    paths.push(extract([...keys.slice(0, i), keys.slice(i).join('.')]));
  }
  return paths.length === 1 ? paths[0] : `coalesce(${paths.join(', ')})`;
}

/** Resolve attributes against the same stored population as ordinary layer export. */
export function layerFilterSql(table: ExportableTable, filter: ParsedFilter): string {
  if (table.type === 'raster') throw new TypeError('Feature filters require a vector layer');
  const json = table.columns.some(column => column.name === 'properties');
  const columns = new Set(propertyColumns(table).map(column => column.name));
  return compileFilter(filter, (field, kind) => {
    if (!json) {
      if (!columns.has(field)) throw new TypeError(`Unknown layer field: ${field}`);
      return typedColumn(field, kind);
    }
    const value = property(field);
    const types = kind === 'number' ? "('BIGINT','UBIGINT','DOUBLE')" : kind === 'boolean' ? "('BOOLEAN')" : "('VARCHAR')";
    return typedValue(`json_extract_string(${value}, '$')`, kind, `json_type(${value}) IN ${types}`);
  }, quoteSqlIdentifier(AUTK_ID_COLUMN));
}
