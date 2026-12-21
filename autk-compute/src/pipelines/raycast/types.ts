import type { AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import type { RaySceneInput } from '../triangle-scene';
import type { GpuWorkspace, GpuMatrix } from '../../workspace/workspace';
import type { Vector3 } from '../render/projection';

export interface RaycastOptions {
    /** Packed local XYZ triples or Point features in scene coordinates. */
    origins: Float32Array | FeatureCollection<Point>;
    sampling:
        | { type: 'direction'; direction: Vector3 }
        | { type: 'directions'; directions: readonly Vector3[] }
        | { type: 'target'; target: Vector3 };
    query: { type: 'any' | 'closest' } | { type: 'all'; maxHits: number; distinctBy?: 'feature' | 'triangle' };
    minDistance?: number;
    maxDistance?: number;
    /** Returns a scalar per hit or miss. Receives hit, direction, originIndex and directionIndex. */
    wgslBody?: string;
    signal?: AbortSignal;
}
/** GPU queries additionally accept local XYZ rows and an optional validity mask in the destination workspace. */
export type GpuRaycastOptions = Omit<RaycastOptions, 'origins'> & {
    origins: RaycastOptions['origins'] | GpuMatrix;
    valid?: GpuMatrix;
};
export interface RayHit {
    layerId?: string;
    autkId?: AutkId;
    featureIndex: number;
    triangleIndex: number;
    partIndex: number;
    distance: number;
    position: Vector3;
    normal: Vector3;
    value: number;
}
export interface RaycastResult {
    /** Enriched origin features when the caller supplied a Point collection. */
    collection?: FeatureCollection<Point>;
    /** One row per origin and direction, in origin-major order. */
    counts: Uint32Array;
    truncated: Uint8Array;
    /** Number of blocked directions per origin. */
    blockedCounts: Uint32Array;
    /** Custom scalar for the first hit or miss. Defaults to 1 or 0. */
    values: Float32Array;
    hit(row: number, rank?: number): RayHit | undefined;
}
export interface PreparedRayScene {
    run(options: RaycastOptions): Promise<RaycastResult>;
    /** Device-side result rows. The destination workspace owns the returned matrix. */
    runGpu(gpu: GpuWorkspace, options: GpuRaycastOptions): Promise<GpuMatrix>;
    /** Run a WGSL body for each retained hit. No hit data leaves the GPU. */
    scatter(
        gpu: GpuWorkspace,
        options: GpuRaycastOptions,
        kernel: {
            inputs: readonly GpuMatrix[];
            outputs: readonly GpuMatrix[];
            body: string;
        },
    ): Promise<void>;
    dispose(): Promise<void>;
}

/** One ray query with either a local triangle mesh or a set of scene layers. */
export type RaycastPipelineParams = RaySceneInput & RaycastOptions;
