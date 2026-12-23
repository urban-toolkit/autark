import type { IdentifiedCollection } from '@urban-toolkit/autk-core';
import type { FeatureCollection, Geometry } from 'geojson';
import type { GpuMatrix, GpuWorkspace, MatrixData } from '../../workspace';

export type FieldSpec =
    | { type: 'scalar' }
    | { type: 'vector'; length: number }
    | { type: 'matrix'; rows: number | 'auto'; cols: number }
    | { type: 'image'; height: number; width: number; channels?: number }
    | { type: 'tensor'; shape: readonly number[] }
    | { type: 'sequence'; shape?: readonly number[] }
    | { type: 'timeseries'; length?: number | 'auto'; channels?: number; irregular?: boolean }
    | { type: 'geometry' };

export type FieldSchema = Readonly<Record<string, FieldSpec>>;
export type GpuField<S extends FieldSpec = FieldSpec> = S extends { type: 'geometry' }
    ? S & { points: GpuMatrix; topology: GpuMatrix; count: number }
    : S & { data: GpuMatrix; offsets?: GpuMatrix };
export type GpuFields<S extends FieldSchema = FieldSchema> = { readonly [K in keyof S]: GpuField<S[K]> };
export type FieldValue = number | FieldValue[] | Geometry | null;
export type HostFields = Record<string, FieldValue[]>;
export interface HostMatrix {
    rows: number;
    cols: number;
    kind: GpuMatrix['kind'];
    data: MatrixData;
}
export interface FieldProgram<S extends FieldSchema = FieldSchema, G extends Geometry | null = Geometry | null> {
    collection: FeatureCollection<G>;
    inputs: S;
    attributes?: Record<string, string>;
    execute(context: { gpu: GpuWorkspace; inputs: GpuFields<S>; rows: number }): Promise<{ outputs: GpuFields }>;
}

export type GpuFieldProgram<S extends FieldSchema = FieldSchema> = Pick<FieldProgram<S>, 'inputs' | 'execute'> & {
    /** Existing workspace handles replace the host collection and its attribute bindings. */
    fields: GpuFields;
    collection?: never;
    attributes?: never;
};

export interface GpuFieldResult<G extends Geometry | null = Geometry | null> {
    collection: IdentifiedCollection<FeatureCollection<G>>;
    outputs: GpuFields;
}
