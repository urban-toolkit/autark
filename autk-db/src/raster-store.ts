import type { RasterBandMetadata } from './interfaces';

export interface CompactRasterPayload {
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  originX: number;
  originY: number;
  /** Lower-left source-CRS corner of the normalized, bottom-up band arrays. */
  sourceMinX: number;
  sourceMinY: number;
  resX: number;
  resY: number;
  sourceCrs: string;
  targetCrs: string;
  bands: RasterBandMetadata[];
  values: Record<string, Float32Array>;
}

export function getRasterStoreKey(workspace: string, tableName: string): string {
  return JSON.stringify([workspace, tableName]);
}

/** Per-instance storage for compact raster payloads owned by a single `AutkDb` instance. */
export class RasterStore {
  private readonly store = new Map<string, CompactRasterPayload>();

  set(workspace: string, tableName: string, payload: CompactRasterPayload): void {
    this.store.set(getRasterStoreKey(workspace, tableName), payload);
  }

  get(workspace: string, tableName: string): CompactRasterPayload | undefined {
    return this.store.get(getRasterStoreKey(workspace, tableName));
  }

  delete(workspace: string, tableName: string): boolean {
    return this.store.delete(getRasterStoreKey(workspace, tableName));
  }

  clear(): void {
    this.store.clear();
  }

  get size(): number {
    return this.store.size;
  }
}
