import { readFileSync } from 'node:fs';

// Both documentation checks and browser runs use the published component table.
export const contracts = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')
  .split('## Component contracts')[1]
  .split('\n## ')[0]
  .split('\n')
  .filter((line) => line.startsWith('| `') && line.split('|').length === 6)
  .map((line) => {
    const [, component, visual, behavior, fixture] = line.split('|').map((cell) => cell.trim());
    return { name: component.replaceAll('`', ''), visual, behavior, fixture };
  });
