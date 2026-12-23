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
    /** All hits default to one per feature in layer scenes and one per triangle in raw meshes. */
    query: { type: 'any' | 'closest' } | { type: 'all'; maxHits: number; distinctBy?: 'feature' | 'triangle' };
    minDistance?: number;
    maxDistance?: number;
    /** Returns a scalar per hit or miss. Receives hit, direction and directionIndex. Only numerical origins expose originIndex. */
    wgslBody?: string;
    signal?: AbortSignal;
}
type NumericalRays = {
    origins: Float32Array | GpuMatrix;
    valid?: GpuMatrix;
    validIds?: never;
};
/** Select Point observers by ID. Only plain numerical origins can use a device mask. */
export type GpuRaycastOptions = Omit<RaycastOptions, 'origins'> & (NumericalRays | {
    origins: FeatureCollection<Point>;
    valid?: never;
    validIds?: ReadonlySet<AutkId>;
});
export type RayHit<S extends RaySceneInput = RaySceneInput> = {
    distance: number;
    position: Vector3;
    normal: Vector3;
    value: number;
} & (S extends { layers: unknown } ? RayFeature : { ownerIndex: number; triangleIndex: number; partIndex: number });

export interface RaySample {
    count: number;
    truncated: boolean;
    value: number;
    blockedCount: number;
    sampleCount: number;
}

/** Accumulate retained hits on the device across multiple batches. */
export interface RayFeatureCounts {
    add(options: GpuRaycastOptions): Promise<void>;
    /** Numerical receivers only. Set contribution (u32) per hit, without indexing the feature counters. */
    addWeighted(options: MeshRayOptions, kernel: {
        inputs: readonly GpuMatrix[];
        outputs: readonly GpuMatrix[];
        maxPerHit: number;
        body: string;
    }): Promise<void>;
    read(): Promise<{
        features: (RayFeature & { value: number })[];
        blockedCount: number;
        truncated: boolean;
    }>;
}

/** Point observers are queried by ID. Raw XYZ arrays have no feature identity. */
export type RaycastResult<
    Origins extends RaycastOptions['origins'] = RaycastOptions['origins'],
    S extends RaySceneInput = RaySceneInput,
> = Origins extends Float32Array
    ? {
          collection?: never;
          counts: Uint32Array;
          truncated: Uint8Array;
          blockedCounts: Uint32Array;
          values: Float32Array;
          /** One row per numerical origin and direction, in origin-major order. */
          hit(row: number, rank?: number): RayHit<S> | undefined;
      }
    : {
          collection: IdentifiedCollection<FeatureCollection<Point>>;
          /** Direction and rank default to zero. Misses and unknown observers return undefined. */
          hitById(observerId: AutkId, options?: { direction?: number; rank?: number }): RayHit<S> | undefined;
          /** A miss has count zero. An unknown observer or direction returns undefined. */
          sampleById(observerId: AutkId, direction?: number): RaySample | undefined;
      };

export type PreparedRayScene<S extends RaySceneInput = RaySceneInput> = {
    run<O extends RaycastOptions['origins']>(options: RaycastOptions & { origins: O }): Promise<RaycastResult<O, S>>;
    dispose(): Promise<void>;
} & (S extends { layers: unknown }
    ? {
          /** Count hits by layer and feature. Each blocker counts once per ray unless distinctBy is 'triangle'. */
          createFeatureCounts(gpu: GpuWorkspace): Promise<RayFeatureCounts>;
      }
    : MeshRayOperations);

type MeshRayOptions = Omit<RaycastOptions, 'origins'> & NumericalRays;
export interface MeshRayOperations {
    /** Device-side hit rows for a raw mesh and numerical origins. */
    runGpu(gpu: GpuWorkspace, options: MeshRayOptions): Promise<GpuMatrix>;
    /** Run WGSL per retained raw mesh hit. ownerIndex addresses the supplied mesh. */
    scatter(
        gpu: GpuWorkspace,
        options: MeshRayOptions,
        kernel: {
            inputs: readonly GpuMatrix[];
            outputs: readonly GpuMatrix[];
            body: string;
        },
    ): Promise<void>;
}

/** One ray query with either a local triangle mesh or a set of scene layers. */
export type RaycastPipelineParams = RaySceneInput & RaycastOptions;
