import { expect, it } from 'vitest';
import * as dom from '../../../../src/dom';
import { contracts } from '../../../fixtures/contracts';

it('documents a unique visual and interaction contract for every component', () => {
  const helpers = new Set(['navigationIndex', 'positionAnchored', 'trapFocus', 'switchControl', 'sizeState']);
  expect(dom.switchControl).toBe(dom.switch);
  const names = Object.keys(dom).filter((name) => !name.startsWith('bind') && !helpers.has(name));
  expect(contracts.map((row) => row.name).sort()).toEqual(names.sort());
  for (const { name, visual, behavior, fixture } of contracts) {
    expect(visual, name).toBeTruthy();
    expect(behavior, name).toBeTruthy();
    expect(fixture, name).toBeTruthy();
  }
});
