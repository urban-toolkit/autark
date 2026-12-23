import { expect, it } from 'vitest';
import type { AutkId } from '@urban-toolkit/autk-core';
import { linked } from '@urban-toolkit/autk-ui';
import { PlotEvent } from '@urban-toolkit/autk-plot';
import { createScatter, dragBrush, clickOverlayToClear } from '../../../../autk-plot/test/fixtures/scatter-brush';

it('links two plots via autk-ui linked(): one committed update on brush end, clear propagation, and zero echoes', () => {
    const left = createScatter();
    const right = createScatter();

    const selection = linked<AutkId[]>({ initial: [] });
    const rightUpdates: number[][] = [];
    const leftUpdates: number[][] = [];

    selection.connect('left', (ids) => {
        leftUpdates.push(ids);
        left.plot.setSelection(ids);
    }, { replay: false });
    selection.connect('right', (ids) => {
        rightUpdates.push(ids);
        right.plot.setSelection(ids);
    }, { replay: false });

    left.plot.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase === 'end') selection.publish(e.selection, 'left');
    });
    right.plot.events.on(PlotEvent.BRUSH, (e) => {
        if (e.phase === 'end') selection.publish(e.selection, 'right');
    });

    // Drag on left plot -> exactly one committed update on right plot, no echo back to left
    dragBrush(left.overlay, [0, 0], [310, 270]);
    expect(rightUpdates).toEqual([[0, 1, 2]]);
    expect(leftUpdates).toEqual([]);

    // Clear brush on left plot -> propagates empty selection to right plot once
    clickOverlayToClear(left.overlay);
    expect(rightUpdates).toEqual([[0, 1, 2], []]);
    expect(leftUpdates).toEqual([]);
});
