import { NonSelectQueryError } from './errors';

/** Accept one SELECT/CTE statement. This is a statement boundary, not a sandbox for untrusted SQL. */
export function validateRawQuery(query: string): string {
  if (typeof query !== 'string') throw new NonSelectQueryError();
  const words: string[] = [];
  let end = query.length;
  let terminated = false;
  let i = 0;
  // DuckDB accepts non-ASCII identifiers/tags; JavaScript \w and \s have different lexical boundaries.
  while (i < query.length) {
    const char = query[i];
    if (/[ \t\n\r\f\v]/.test(char)) { i++; continue; }
    if (query.startsWith('--', i)) {
      const newline = /[\r\n]/.exec(query.slice(i + 2));
      i = newline ? i + 2 + newline.index + 1 : query.length;
      continue;
    }
    if (query.startsWith('/*', i)) {
      let depth = 1;
      i += 2;
      while (i < query.length && depth > 0) {
        if (query.startsWith('/*', i)) { depth++; i += 2; }
        else if (query.startsWith('*/', i)) { depth--; i += 2; }
        else i++;
      }
      if (depth) throw new NonSelectQueryError();
      continue;
    }
    if (terminated) throw new NonSelectQueryError();
    if (char === ';') { end = i; terminated = true; i++; continue; }
    if (char === "'" || char === '"') {
      const quote = char;
      const escapedString = quote === "'" && i > 0 && /[eE]/.test(query[i - 1]) && (i < 2 || !/[A-Za-z_0-9$\u0080-\uFFFF]/.test(query[i - 2]));
      i++;
      let closed = false;
      while (i < query.length) {
        if (escapedString && query[i] === '\\') { i += 2; continue; }
        if (query[i] === quote) {
          if (query[i + 1] === quote) { i += 2; continue; }
          i++; closed = true; break;
        }
        i++;
      }
      if (!closed) throw new NonSelectQueryError();
      continue;
    }
    if (char === '$') {
      const delimiter = /^\$(?:[A-Za-z_\u0080-\uFFFF][A-Za-z_0-9\u0080-\uFFFF]*)?\$/.exec(query.slice(i))?.[0];
      if (delimiter) {
        const close = query.indexOf(delimiter, i + delimiter.length);
        if (close < 0) throw new NonSelectQueryError();
        i = close + delimiter.length;
        continue;
      }
    }
    if (/[A-Za-z_\u0080-\uFFFF]/.test(char)) {
      const word = /^[A-Za-z_\u0080-\uFFFF][A-Za-z_0-9$\u0080-\uFFFF]*/.exec(query.slice(i))![0];
      words.push(word.toLowerCase()); i += word.length; continue;
    }
    i++;
  }
  const forbidden = new Set(['insert', 'update', 'delete', 'create', 'alter', 'drop', 'truncate', 'copy', 'attach', 'detach', 'export', 'pragma', 'install', 'load', 'call', 'use']);
  if (!['select', 'with'].includes(words[0]) || words.some(word => forbidden.has(word))) throw new NonSelectQueryError();
  return query.slice(0, end);
}
