import { expect, it } from 'vitest';
import { Camera } from '@urban-toolkit/autk-core';
import { buildCameraMatrices, resolveRenderViewpoints } from '../../../../../../src/pipelines/render/viewpoint';

it('uses a nonparallel up vector for one camera looking perpendicular to the map surface', () => {
    const resolved = resolveRenderViewpoints({
        collection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {},
            geometry: { type: 'Point', coordinates: [-8230000, 4940000, 1.5] },
        }] }, sampling: { directions: 1, pitchDeg: 90 },
    });
    expect(resolved.samples).toHaveLength(1);
    expect(resolved.samples[0].lookAt).toEqual([-8230000, 4940000, 2.5]);
    const matrix = buildCameraMatrices(resolved.samples, [-8230000, 4940000], 90, 1, 5000);
    expect(Array.from(matrix)).toEqual(Array.from(Camera.buildViewProjection({
        eye: [0, 0, 1.5], lookAt: [0, 0, 2.5], up: [0, 1, 0], fovDeg: 90, aspect: 1, near: 1, far: 5000,
    })));
    expect(Math.abs(matrix[0])).toBeGreaterThan(0.5);
    expect(Math.abs(matrix[5])).toBeGreaterThan(0.5);
});
