// The device is shared. Record work in isolation and submit a whole group in
// one synchronous error scope. Never leave an error scope open across await.
type RecordPass = (encoder: GPUCommandEncoder) => void;
export class CommandSequence {
    private pending: RecordPass[] = [];
    private spare = new Map<number, GPUBuffer[]>();
    private bytes = 0;
    private retire: GPUBuffer[] = [];
    private retiredBytes = 0;
    private failure?: unknown;

    record(pass: RecordPass) {
        this.pending.push(pass);
    }
    get full() {
        return this.pending.length >= 256 || this.retiredBytes >= 32 * 1024 ** 2;
    }

    take(bytes: number) {
        const buffer = this.spare.get(bytes)?.pop();
        if (buffer) {
            this.bytes -= bytes;
            // Respect queue order even if this buffer was written earlier in this group.
            this.record((encoder) => encoder.clearBuffer(buffer));
        }
        return buffer;
    }

    recycle(buffer: GPUBuffer) {
        if (this.bytes + buffer.size <= 32 * 1024 ** 2) {
            const pool = this.spare.get(buffer.size) ?? [];
            pool.push(buffer);
            this.spare.set(buffer.size, pool);
            this.bytes += buffer.size;
        } else {
            this.retire.push(buffer);
            this.retiredBytes += buffer.size;
        }
    }

    async flush(submit: (commands: RecordPass[]) => Promise<void>) {
        if (this.failure) throw this.failure;
        if (!this.pending.length) return;
        const commands = this.pending;
        const retire = this.retire;
        this.pending = [];
        this.retire = [];
        this.retiredBytes = 0;
        try {
            await submit(commands);
        } catch (e) {
            this.failure = e;
            throw e;
        } finally {
            for (const buffer of retire) buffer.destroy();
        }
    }
    close() {
        for (const list of this.spare.values()) for (const b of list) b.destroy();
        for (const b of this.retire) b.destroy();
        this.pending = [];
        this.retire = [];
        this.spare.clear();
    }
}
