import { ComputeGpgpu } from '@urban-toolkit/autk-compute';
import type { FeatureCollection, Point } from 'geojson';
import type { InstantShadow, ShadowTriangle, ShadowVector } from '../../../src/shadows/src/geometry';
import shader from './reference-instant.wgsl?raw';

/**
 * Compute instantaneous shadows in parallel on the GPU, using a brute-force triangle scan.
 * Inputs share a local Cartesian meter frame with x east, y north and z up. This deliberately
 * unoptimized reference is intended for small scenes, not an interactive city-wide workload.
 */
export async function computeInstantShadows(
    receivers: readonly ShadowVector[], towardSun: ShadowVector, triangles: readonly ShadowTriangle[],
): Promise<InstantShadow[]> {
    const length = Math.hypot(...towardSun);
    if (!towardSun.every(Number.isFinite) || !Number.isFinite(length) || length === 0) {
        throw new Error('Sun direction must be finite and nonzero.');
    }
    if (receivers.some(point => !point.every(Number.isFinite))) throw new Error('Receiver coordinates must be finite.');
    for (const triangle of triangles) {
        if (!triangle.sourceId.trim()) throw new Error('Each triangle needs a source ID.');
        if (triangle.vertices.some(vertex => !vertex.every(Number.isFinite))) throw new Error('Triangle vertices must be finite.');
    }
    if (triangles.length >= 2 ** 24) throw new Error('Too many triangles for the GPU reference.');
    if (towardSun[2] <= 0) return receivers.map(() => ({ status: 'no-daylight' }));
    if (!triangles.length) return receivers.map(() => ({ status: 'sunlit' }));
    if (!receivers.length) return [];

    // Rebase before conversion to f32: world-scale coordinates otherwise lose sub-meter precision.
    const origin = receivers[0];
    const ordered = [...triangles].sort((a, b) => a.sourceId < b.sourceId ? -1 : a.sourceId > b.sourceId ? 1 : 0);
    const values = ordered.flatMap(triangle => triangle.vertices.flatMap(point => point.map((value, axis) => value - origin[axis])));
    const collection: FeatureCollection<Point> = {
        type: 'FeatureCollection',
        features: receivers.map(point => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] },
            properties: { rx: point[0] - origin[0], ry: point[1] - origin[1], rz: point[2] - origin[2] } })),
    };
    const output = await new ComputeGpgpu().run({
        collection, variableMapping: { rx: 'rx', ry: 'ry', rz: 'rz' },
        uniforms: { sun_x: towardSun[0] / length, sun_y: towardSun[1] / length, sun_z: towardSun[2] / length },
        uniformArrays: { triangles: values }, wgslBody: shader, resultField: 'source',
    });
    return output.features.map(feature => {
        const index = feature.properties?.compute?.source;
        if (!Number.isSafeInteger(index) || index < 0 || index > ordered.length) {
            throw new Error('GPU returned an invalid shadow source index.');
        }
        return index === 0 ? { status: 'sunlit' } : { status: 'shadow', sourceId: ordered[index - 1].sourceId };
    });
}
