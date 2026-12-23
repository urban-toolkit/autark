import { describe, expect, it } from 'vitest';
import { choices, date, decimal, interval, text } from '../../../../src/index';

describe('form field codecs', () => {
  it('falls back on malformed URLs and rejects invalid writes', () => {
    const view = choices({
      amount: decimal({ fallback: 1 }),
      name: text({ fallback: 'A', maxLength: 2 }),
      date: date({ fallback: '2024-02-29' }),
      bounds: interval({ min: 0, max: 10, fallback: [0, 10] }),
    });
    const restored = view.read(new URLSearchParams('amount=0x10&name=long&date=2025-02-29&bounds=7,2'));
    expect(restored).toEqual(view.value);
    expect(() => view.set('amount', Infinity)).toThrow(RangeError);
    expect(() => view.set('bounds', [0, 11])).toThrow(RangeError);
    view.set('name', '');
    expect(view.params().get('name')).toBe('');
    expect(view.read(view.params()).name).toBe('');
  });
});
