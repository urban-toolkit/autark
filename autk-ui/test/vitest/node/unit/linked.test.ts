import { describe, expect, it } from 'vitest';
import { linked } from '../../../../src/index';

describe('linked', () => {
  it('replays on connect, skips its origin and echoes, and frees replaced views', () => {
    const hover = linked<number | null>({ initial: null, equals: Object.is });
    const calls: Array<[string, number | null]> = [];
    const off = hover.connect('chart', (id) => {
      calls.push(['old', id]);
      hover.publish(99);
    });
    hover.publish(7, 'map');
    hover.publish(7, 'map');
    const offNew = hover.connect('chart', (id) => calls.push(['new', id]));
    off(); // an older chart finished tearing down
    hover.publish(8, 'map');
    hover.publish(9, 'chart');
    offNew();
    hover.publish(10);
    expect(calls).toEqual([
      ['old', null],
      ['old', 7],
      ['new', 7],
      ['new', 8],
    ]);
    expect(hover.value).toBe(10);
  });

  it('updates a replacement connected during delivery exactly once', () => {
    const link = linked({ initial: 0 });
    const received: number[] = [];
    let off = () => {};
    link.connect(
      'map',
      () => {
        off();
        link.connect('chart', (n) => received.push(n));
      },
      { replay: false },
    );
    off = link.connect(
      'chart',
      () => {
        throw new Error('detached target called');
      },
      { replay: false },
    );
    link.publish(1);
    expect(received).toEqual([1]);
  });
});

it('continues delivering to healthy views before reporting a subscriber failure', () => {
  const channel = linked({ initial: 0, equals: Object.is });
  let observed = 0;
  channel.connect('failing', (value) => { if (value) throw new Error('render failed'); });
  channel.connect('healthy', (value) => { observed = value; });
  expect(() => channel.publish(1)).toThrow('render failed');
  expect(observed).toBe(1);
});

it('keeps a replacement installed during a failed replay to a late subscriber', () => {
  const results = linked({ initial: 'initial' });
  results.publish('current');
  const seen: string[] = [];
  expect(() => results.connect('summary', () => {
    results.connect('summary', value => seen.push(value));
    throw new Error('old mount failed');
  })).toThrow('old mount failed');
  results.publish('next');
  expect(seen).toEqual(['current', 'next']);
});
