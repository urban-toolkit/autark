// Copied into the isolated npm consumer so all imports resolve to the packed artifacts.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { FeatureIndex, allocateFeatureId, ensureAutkIds, reserveAutkIds } from '@urban-toolkit/autk-core';

function collection(ids) {
    return {
        type: 'FeatureCollection',
        features: ids.map(autkId => ({
            type: 'Feature', autkId, properties: {}, geometry: { type: 'Point', coordinates: [1, 2] },
        })),
    };
}

function indexedSnapshot(ids) {
    const input = collection(ids);
    const refs = [input, input.features, ...input.features.flatMap(f => [f, f.properties, f.geometry])];
    return { index: new FeatureIndex(input), refs: refs.map(value => new WeakRef(value)) };
}

if (isMainThread) {
    // A distinct module instance in this realm must see the same high-water mark.
    const second = await import(import.meta.resolve('@urban-toolkit/autk-core') + '?second-bundle');
    assert.notEqual(second.allocateFeatureId, allocateFeatureId);
    const first = allocateFeatureId();
    assert.equal(second.allocateFeatureId(), first + 1);

    const count = 3;
    const start = reserveAutkIds(count);
    const worker = new Worker(new URL(import.meta.url), { workerData: { start, count } });
    const next = second.allocateFeatureId();
    assert.equal(next, start + count);
    const message = once(worker, 'message');
    const exited = once(worker, 'exit');
    const [result] = await message;
    assert.deepEqual(await exited, [0]);
    const index = new FeatureIndex(result);
    assert.deepEqual(index.idsAt([0, 1, 2]), [start, start + 1, start + 2]);
    assert.equal(allocateFeatureId(), next + 1);

    for (const ids of [[7, 8], [29, 7]]) {
        const snapshot = indexedSnapshot(ids);
        // WeakRef targets are kept alive until the end of the current job.
        await setImmediate();
        globalThis.gc();
        assert.ok(snapshot.refs.every(ref => ref.deref() === undefined), 'FeatureIndex retained source data');
        assert.deepEqual(snapshot.index.idsAt([0, 1]), ids);
    }
    console.log('Packed allocator, worker reservation, exhaustion and index retention checks passed.');
} else {
    // A worker owns a separate allocator. Assign its host-reserved block explicitly.
    const { start, count } = workerData;
    const output = collection(Array.from({ length: count }, (_, i) => start + i));
    ensureAutkIds(output);
    parentPort.postMessage(output);

    // Exhaust only this disposable realm. The failed batch must leave the last ID available.
    const max = Number.MAX_SAFE_INTEGER;
    ensureAutkIds(collection([max - 1]));
    const batch = collection([undefined, undefined]);
    for (const feature of batch.features) delete feature.autkId;
    assert.throws(() => ensureAutkIds(batch), RangeError);
    assert.ok(batch.features.every(feature => !Object.hasOwn(feature, 'autkId')));
    assert.throws(() => reserveAutkIds(2), RangeError);
    assert.equal(allocateFeatureId(), max);
    assert.throws(() => allocateFeatureId(), RangeError);
    assert.equal(new FeatureIndex(collection([max])).idAt(0), max);
}
