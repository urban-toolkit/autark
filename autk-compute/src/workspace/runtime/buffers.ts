import type { CommandSequence } from './sequence';
import { markMatrix } from './handles';
import { GpuPipeline } from './gpu-pipeline';
import { checkDevice } from './device-manager';

// Only arrays packed internally for portable models qualify. Weak keys let a
// temporary workspace release storage without retaining any training arrays.
const originals = new WeakMap<GPUBuffer, Float32Array>();

export interface GpuMatrix {
    readonly rows: number;
    readonly cols: number;
    readonly kind: 'f32' | 'u32';
}
/** @inline */
type Data = Float32Array | Uint32Array;
export type MatrixData = Data | Float64Array;
export function size(rows: number, cols: number) {
    if (![rows, cols].every((n) => Number.isSafeInteger(n) && n > 0) || rows * cols > 0xffffffff)
        throw new RangeError('Expected a nonempty matrix with u32 indices.');
    return rows * cols;
}

/** Workspace storage and readback accounting. Nested scopes borrow their inputs. */
export abstract class GpuBuffers extends GpuPipeline {
    /** @hidden */
    protected commands?: CommandSequence;

    protected async flush() {
        await this.commands?.flush((passes) =>
            this.submitInErrorScopes(this.device, 'sequence', () => {
                const encoder = this.device.createCommandEncoder();
                for (const pass of passes) pass(encoder);
                this.device.queue.submit([encoder.finish()]);
            }).catch((error) => {
                this.pipelines.clear();
                throw error;
            }),
        );
        this.check();
    }

    private recycle(buffer: GPUBuffer) {
        originals.delete(buffer);
        this.account(-buffer.size);
        if (this.commands) this.commands.recycle(buffer);
        else buffer.destroy();
    }
    protected readonly buffers = new Map<GpuMatrix, GPUBuffer>();
    protected readonly borrowed = new Set<GpuMatrix>();
    private closed = false;
    protected constructor(
        protected readonly device: GPUDevice,
        protected readonly signal?: AbortSignal,
        protected readonly pipelines = new Map<string, GPUComputePipeline>(),
        protected readonly counters = { reads: 0, bytesRead: 0, liveBytes: 0, peakBytes: 0 },
    ) {
        super();
    }

    /** Successful storage readbacks, including reads in nested algorithm calls. */
    get readbacks() {
        const { reads, bytesRead } = this.counters;
        return { reads, bytesRead };
    }

    /** Live matrix storage across nested scopes. Excludes reusable buffers, staging, textures and driver allocations. */
    get memory() {
        const { liveBytes, peakBytes } = this.counters;
        return { liveBytes, peakBytes };
    }

    protected account(bytes: number) {
        this.counters.liveBytes += bytes;
        this.counters.peakBytes = Math.max(this.counters.peakBytes, this.counters.liveBytes);
    }

    protected disposeBuffers() {
        this.closed = true;
        for (const [matrix, buffer] of this.buffers)
            if (!this.borrowed.has(matrix)) {
                this.recycle(buffer);
            }
        this.buffers.clear();
        this.borrowed.clear();
    }

    /** Allocate cleared matrix storage without uploading a JavaScript array. */
    async zeros(rows: number, cols = 1, kind: GpuMatrix['kind'] = 'f32') {
        this.check();
        if (this.commands) {
            const buffer = this.commands.take(size(rows, cols) * 4);
            if (buffer) {
                const handle = markMatrix(Object.freeze({ rows, cols, kind }));
                this.buffers.set(handle, buffer);
                this.account(buffer.size);
                return handle;
            }
        }
        return this.submitInErrorScopes(this.device, 'allocate', () => this.allocate(rows, cols, kind));
    }

    protected check() {
        this.signal?.throwIfAborted();
        checkDevice(this.device);
        if (this.closed) throw new Error('GPU workspace has expired.');
    }

    protected buffer(matrix: GpuMatrix) {
        this.check();
        const buffer = this.buffers.get(matrix);
        if (!buffer) throw new Error('Released or foreign GPU matrix.');
        return buffer;
    }

    protected rememberInput(matrix: GpuMatrix, data: Float32Array) {
        originals.set(this.buffer(matrix), data);
    }

    protected originalInput(matrix: GpuMatrix) {
        return originals.get(this.buffer(matrix));
    }

    protected bindStorage(matrix: GpuMatrix) {
        const buffer = this.buffer(matrix);
        // A custom pass can write any binding, including via a borrowed alias.
        originals.delete(buffer);
        return buffer;
    }

    protected get maxMatrixBytes() {
        const { maxBufferSize, maxStorageBufferBindingSize } = this.device.limits;
        return Math.min(maxBufferSize, maxStorageBufferBindingSize);
    }

    protected allocate(rows: number, cols: number, kind: GpuMatrix['kind'], data?: Data) {
        const bytes = size(rows, cols) * 4;
        if (bytes > this.maxMatrixBytes) throw new RangeError('Matrix exceeds GPU storage limits.');
        const handle = markMatrix(Object.freeze({ rows, cols, kind }));
        this.buffers.set(
            handle,
            this.createBuffer(
                this.device,
                bytes,
                GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
                data,
            ),
        );
        this.account(this.buffers.get(handle)!.size);
        return handle;
    }

    // Transfer ownership of both rows to one logical vector. Bind only the first
    // row in user shaders. The tail follows the same buffer across scopes.
    protected columnRow(packed: GpuMatrix) {
        const row = markMatrix(Object.freeze({ ...packed, rows: 1 }));
        this.buffers.set(row, this.buffer(packed));
        this.buffers.delete(packed);
        return row;
    }

    /** Upload row-major values. JavaScript row vectors retain sub-f32 offsets for centering. */
    async upload(data: MatrixData | readonly number[], cols = 1): Promise<GpuMatrix> {
        this.check();
        return this.submitInErrorScopes(this.device, 'upload', () => {
            if (data instanceof Uint32Array || data instanceof Float32Array)
                return this.allocate(data.length / cols, cols, data instanceof Uint32Array ? 'u32' : 'f32', data);
            const values = Float32Array.from(data);
            if (!values.every(Number.isFinite)) throw new Error('Expected finite values within f32 range.');
            if (data.length === cols && data.some((v, i) => v !== values[i])) {
                const packed = new Float32Array(cols * 2);
                packed.set(values);
                data.forEach((v, i) => (packed[cols + i] = v - values[i]));
                return this.columnRow(this.allocate(2, cols, 'f32', packed));
            }
            return this.allocate(data.length / cols, cols, 'f32', values);
        });
    }

    release(matrix: GpuMatrix) {
        if (this.borrowed.has(matrix)) throw new Error('Cannot release a borrowed algorithm input.');
        const buffer = this.buffer(matrix);
        this.recycle(buffer);
        this.buffers.delete(matrix);
    }

    async read(matrix: GpuMatrix): Promise<MatrixData> {
        if (this.commands) await this.flush();
        const source = this.buffer(matrix);
        const device = this.device;
        let staging: GPUBuffer | undefined;
        try {
            const copy = await this.submitInErrorScopes(device, 'read', () => {
                staging = this.createStagingBuffer(device, source.size);
                const encoder = device.createCommandEncoder();
                encoder.copyBufferToBuffer(source, 0, staging, 0, source.size);
                device.queue.submit([encoder.finish()]);
                return staging;
            });
            const result = await this.mapReadBuffer<Data>(copy, matrix.kind === 'u32' ? Uint32Array : Float32Array);
            this.check();
            this.counters.reads++;
            this.counters.bytesRead += result.byteLength;
            if (result.length > matrix.rows * matrix.cols)
                return Float64Array.from({ length: matrix.cols }, (_, i) => result[i] + result[i + matrix.cols]);
            return result;
        } finally {
            staging?.destroy();
        }
    }
}
