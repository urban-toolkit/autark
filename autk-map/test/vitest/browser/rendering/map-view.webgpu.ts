import { expect, test } from 'vitest';
import { MapEvent } from '../../../../src';
import { mapCase } from '../../../fixtures/map-scene';

const center = { longitude: -73.97, latitude: 40.78 };

test('wheel navigation takes over an active flight', mapCase(async ({ map }) => {
    map.setView({ center, zoom: 12 });
    const phases: string[] = [];
    map.events.on(MapEvent.CAMERA, ({ phase, source }) => {
        phases.push(`${source} ${phase}`);
        if (source === 'api' && phase === 'move') {
            const { left, top, width, height } = map.canvas.getBoundingClientRect();
            map.canvas.dispatchEvent(new WheelEvent('wheel', {
                clientX: left + width / 2, clientY: top + height / 2, deltaY: -100, cancelable: true,
            }));
        }
    });
    await map.flyTo({ center, zoom: 16 }, { duration: 10000 });
    expect(phases.slice(0, 4)).toEqual(['api start', 'api move', 'pointer start', 'pointer move']);
    expect(phases).not.toContain('api end');
    expect(map.getView()!.zoom).not.toBeCloseTo(16);
}));

test('destroying a map from a start listener stops its flight', mapCase(async ({ map }) => {
    map.setView({ center, zoom: 12 });
    const eye = map.camera.getEye();
    map.events.on(MapEvent.CAMERA, ({ phase }) => {
        if (phase === 'start') map.destroy();
    });
    await map.flyTo({ center, zoom: 16 });
    expect(map.camera.getEye()).toEqual(eye);
}));
