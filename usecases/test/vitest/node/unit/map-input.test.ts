import { expect, it, vi } from 'vitest';
import { ChroniclesMap } from '../../../../src/chronicles/map';
import { UrbaneMap } from '../../../../src/urbane/src/map';

const options = vi.hoisted(() => vi.fn());
vi.mock('@urban-toolkit/autk-map', async importOriginal => ({
    ...await importOriginal<typeof import('@urban-toolkit/autk-map')>(),
    AutkMap: class {
        constructor(_canvas: HTMLCanvasElement, config: unknown) { options(config); }
    },
}));

it('enables two-finger rotation while preserving each application’s picking gestures', () => {
    const canvas = {} as HTMLCanvasElement;
    new UrbaneMap(canvas);
    expect(options).toHaveBeenLastCalledWith(expect.objectContaining({
        pickOn: 'tap-or-double-click', touchOrbit: 'twist',
    }));
    new ChroniclesMap(canvas);
    expect(options).toHaveBeenLastCalledWith(expect.objectContaining({
        pickOn: 'both', touchOrbit: 'twist',
    }));
});
