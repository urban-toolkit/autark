import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as dom from '../src/dom';

it('documents each component and exercises it in its stated browser fixture', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const docs = read('../COMPONENTS.md');
  const fixtures = read('./browser/fixtures.ts');
  const helpers = new Set(['navigationIndex', 'positionAnchored', 'trapFocus', 'switchControl', 'sizeState']);
  expect(dom.switchControl).toBe(dom.switch);
  for (const name of Object.keys(dom)) {
    if (name.startsWith('bind') || helpers.has(name)) continue;
    const row = docs.split('\n').find((line) => line.startsWith('| `' + name + '` |'));
    expect(row, name + ' needs a component contract').toBeDefined();
    const [, , visual, behavior, fixture] = row!.split('|').map((cell) => cell.trim());
    expect(visual).toBeTruthy();
    expect(behavior).toBeTruthy();
    const body = fixtures.split('function ' + fixture + '() {')[1]?.split('\n}')[0];
    expect(body, name + ' in ' + fixture).toContain('ui.' + name + '(');
  }
});
