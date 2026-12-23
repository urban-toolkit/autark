import { expect, it, vi } from 'vitest';
import { workspaceNavigation } from '../../../../src/taxivis/navigation';

it('coalesces Back and Forward while a second map opens without reinitializing or saving over history', async () => {
  const navigation = workspaceNavigation();
  let release!: () => void;
  const mounting = new Promise<void>(resolve => { release = resolve; });
  const applied: string[] = [];
  const ready = vi.fn();
  let view = 'initial';
  const opening = navigation.open(async (valid, initial) => {
    const saved = view;
    if (initial) await mounting;
    if (valid()) applied.push(saved);
  }, ready);
  view = 'back';
  navigation.invalidate();
  view = 'forward';
  navigation.invalidate();
  release();
  await opening;
  expect(applied).toEqual(['forward']);
  expect(ready.mock.calls).toEqual([[false]]);
});

it('ignores a late failure on disposal and reports a current failure', async () => {
  const navigation = workspaceNavigation();
  const ready = vi.fn();
  await expect(navigation.open(async () => { throw Error('current'); }, ready)).rejects.toThrow('current');
  const opening = navigation.open(async () => { throw Error('stale'); }, ready);
  navigation.dispose();
  await opening;
  expect(ready).not.toHaveBeenCalled();
});
