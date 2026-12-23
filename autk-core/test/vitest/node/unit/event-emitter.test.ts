import { expect, it, vi } from 'vitest';
import { EventEmitter } from '../../../../src';

it('delivers events synchronously and removes only the specified listener and event', () => {
    const events = new EventEmitter<{ select: number; hover: number }>();
    const selected = vi.fn();
    const shared = vi.fn();
    events.on('select', selected);
    events.on('select', shared);
    events.on('hover', shared);
    events.emit('select', 1);
    events.off('select', shared);
    events.emit('select', 2);
    events.emit('hover', 3);
    expect(selected.mock.calls).toEqual([[1], [2]]);
    expect(shared.mock.calls).toEqual([[1], [3]]);
});

it('propagates errors from listeners to the caller', () => {
    const events = new EventEmitter<{ update: number }>();
    const error = new Error('Update failed');
    events.on('update', () => { throw error; });
    expect(() => events.emit('update', 42)).toThrow(error);
});
