import { describe, expect, it } from 'vitest';
import { choice, choices } from '../../../../src/index';

const model = () => choices({ level: choice(['town', 'state'], 'town'), view: choice(['votes', 'shift'], 'votes') });

describe('choices', () => {
  it('notifies every listener in order for nested edits, with each change metadata', () => {
    const settings = model();
    const observed: unknown[] = [];
    settings.onChange((_next, _previous, { source }) => {
      if (source === 'first') {
        settings.set('view', 'shift', { source: 'second' });
        settings.set('level', 'town', { source: 'third' });
      }
    });
    settings.onChange((next, previous, { source }) => observed.push([source, previous, next]));
    settings.set('level', 'state', { source: 'first' });
    const values = [
      { level: 'town', view: 'votes' },
      { level: 'state', view: 'votes' },
      { level: 'state', view: 'shift' },
      { level: 'town', view: 'shift' },
    ];
    expect(observed).toEqual(['first', 'second', 'third'].map((source, i) => [source, values[i], values[i + 1]]));
  });

  it('does not strand a committed edit or poison later notifications when a listener throws', () => {
    const settings = model();
    const failure = new Error('draw failed');
    const observed: string[] = [];
    const off = settings.onChange(() => {
      if (settings.value.view === 'shift') return;
      settings.set('view', 'shift');
      throw failure;
    });
    settings.onChange((next) => observed.push(next.view));
    expect(() => settings.set('level', 'state')).toThrow(failure);
    off();
    settings.set('view', 'votes');
    expect(observed).toEqual(['votes', 'shift', 'votes']);
  });

  it('updates dependent fields atomically on user edit while restore honors both fields', () => {
    const settings = choices(
      {
        level: choice(['town', 'state'], 'town'),
        view: choice(['votes', 'shift'], 'votes'),
      },
      { edit: (patch) => (patch.level ? { ...patch, view: 'votes' } : patch) },
    );
    const observed: unknown[] = [];
    settings.onChange((next) => observed.push(next));
    settings.restore(new URLSearchParams('level=state&view=shift'));
    settings.set('level', 'town');
    expect(observed).toEqual([
      { level: 'state', view: 'shift' },
      { level: 'town', view: 'votes' },
    ]);
  });
});
