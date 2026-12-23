import type { AutkId, IdentifiedCollection } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Point } from 'geojson';
import type { RayFeature, RaySceneInput } from '../triangle-scene';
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
export type RayHit = {
    distance: number;
    position: Vector3;
    normal: Vector3;
    value: number;
} & (
    | (RayFeature & { ownerIndex?: never; triangleIndex?: never; partIndex?: never })
    | { ownerIndex: number; triangleIndex: number; partIndex: number; layerId?: never; autkId?: never }
);
export interface RaycastResult {
    /** Enriched origin features when the caller supplied a Point collection. */
    collection?: IdentifiedCollection<FeatureCollection<Point>>;
    /** One row per origin and direction, in origin-major order. */
    counts: Uint32Array;
    truncated: Uint8Array;
    /** Number of blocked directions per origin. */
    blockedCounts: Uint32Array;
    /** Custom scalar for the first hit or miss. Defaults to 1 or 0. */
    values: Float32Array;
    /** Look up an observer by session ID. Direction and hit rank are zero-based and default to zero.
     * Returns undefined for absent observers, raw origins, misses and out-of-bounds requests. */
    hitById(observerId: AutkId, options?: { direction?: number; rank?: number }): RayHit | undefined;
    /** Packed row access for numerical callers. */
    hit(row: number, rank?: number): RayHit | undefined;
}
export interface PreparedRayScene {
    /** Number of feature counters needed for scatter. Raw meshes have no source features. */
    readonly featureCount: number;
    /** Attach one scalar per packed owner to its original layer and session ID. */
    featureValues(values: ArrayLike<number>): (RayFeature & { value: number })[];
    run(options: RaycastOptions): Promise<RaycastResult>;
    /** Device-side result rows. The destination workspace owns the returned matrix. */
    runGpu(gpu: GpuWorkspace, options: GpuRaycastOptions): Promise<GpuMatrix>;
    /** Run a WGSL body for each retained hit. The body receives the packed u32 ownerIndex. No hit data leaves the GPU. */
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
