// Run from the repository root with node --expose-gc usecases/test/pulse-identity-benchmark.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { cpus } from 'node:os';
import { createServer } from 'vite';
import { FeatureIndex, reserveAutkIds } from '@urban-toolkit/autk-core';

if (!global.gc) throw new Error('Run with --expose-gc to measure retained heap.');
const server = await createServer({ configFile: false, logLevel: 'error', server: { middlewareMode: true, watch: null, ws: false } });
const hash = createHash('sha256');
function input(file) {
    const bytes = readFileSync(new URL('../public/data/urban-pulse/' + file, import.meta.url));
    hash.update(bytes);
    return JSON.parse(bytes);
}

function summary(samples) {
    const sorted = [...samples].sort((a, b) => a - b);
    return { p50: sorted[Math.ceil(samples.length / 2) - 1], p95: sorted[Math.ceil(samples.length * 0.95) - 1], samples };
}

function measure(action, count) {
    const start = performance.now();
    let result;
    for (let i = 0; i < count; i++) result = action();
    return { result, us: (performance.now() - start) * 1000 / count };
}

function retained(build) {
    global.gc();
    const before = process.memoryUsage().heapUsed;
    const copies = Array.from({ length: 100 }, () => build());
    global.gc();
    const bytes = process.memoryUsage().heapUsed - before;
    assert.equal(copies[99].views.length, 6);
    return bytes / copies.length;
}

try {
    const { parsePulseDataset } = await server.ssrLoadModule('/usecases/src/urban-pulse/data.ts');
    const { PulseIndex, buildRankCollection } = await server.ssrLoadModule('/usecases/src/urban-pulse/selection.ts');
    const { searchSimilarPulses } = await server.ssrLoadModule('/usecases/src/urban-pulse/similarity.ts');
    reserveAutkIds(10000);
    const cities = input('manifest.json').datasets.map(dataset => parsePulseDataset(dataset, input(dataset.pulseFile)));
    const pulses = cities.flat();
    const records = new Map(pulses.map(pulse => [pulse.id, pulse]));
    const ranks = ['hour', 'dayOfWeek', 'month'].map(resolution =>
        buildRankCollection(pulses, resolution, new Map()).features.map(feature => records.get(feature.properties.pulseId)));
    const result = searchSimilarPulses(pulses[0], pulses);
    const sorted = [...result.matches.map(match => match.pulse), ...result.references];
    const orders = [...cities, ...ranks, sorted];
    const expected = sorted.slice(0, 20).map(pulse => pulse.id);
    const targets = expected.map(key => pulses.indexOf(records.get(key)));

    // Model the former IndexLookup storage and conversion steps beside the same six core indexes.
    function build(shared) {
        const domain = shared ? new PulseIndex(pulses) : new Map(records);
        const views = orders.map(rows => {
            const features = rows.map(pulse => ({
                type: 'Feature', geometry: null, properties: null, ...(shared && { autkId: pulse.autkId }),
            }));
            const index = new FeatureIndex({ type: 'FeatureCollection', features });
            if (shared) return { index };
            const keys = rows.map(row => row.id);
            const positions = new Map();
            keys.forEach((key, i) => positions.set(key, i));
            return { index, keys, positions };
        });
        return { views, domain };
    }

    function trial(shared) {
        const create = () => build(shared);
        const { views, domain } = create();
        const source = views[5];
        const rank = views[2];
        const ids = source.index.idsAt(expected.map((_, i) => i));
        const update = () => {
            const keys = shared ? domain.pulseIds(ids) : source.index.positionsOf(ids).map(i => source.keys[i]);
            const selection = shared ? domain.sessionIds(keys) : rank.index.idsAt(keys.map(key => rank.positions.get(key)));
            return rank.index.positionsOf(selection);
        };
        assert.deepEqual(update(), targets);
        return { create, update, setupUs: [], updateUs: [], heapBytes: [] };
    }

    const previous = trial(false);
    const current = trial(true);
    const validationRows = sorted.map(pulse => ({ type: 'Feature', geometry: null, properties: null, autkId: pulse.autkId }));
    const validate = () => new FeatureIndex({ type: 'FeatureCollection', features: validationRows });
    const validationUs = [];
    for (let i = 0; i < 110; i++) {
        for (const sample of i % 2 ? [previous, current] : [current, previous]) {
            const setup = measure(sample.create, 5);
            const update = measure(sample.update, 500);
            assert.deepEqual(update.result, targets);
            if (i >= 10) {
                sample.setupUs.push(setup.us);
                sample.updateUs.push(update.us);
            }
        }
        const validation = measure(validate, 100);
        if (i >= 10) validationUs.push(validation.us);
    }
    for (let i = 0; i < 10; i++) {
        for (const sample of i % 2 ? [previous, current] : [current, previous]) {
            sample.heapBytes.push(retained(sample.create));
        }
    }
    const report = trial => ({
        setupUs: summary(trial.setupUs), updateUs: summary(trial.updateUs), heapBytes: summary(trial.heapBytes),
    });
    console.log(JSON.stringify({
        status: 'passed', node: process.version, cpu: cpus()[0].model, inputHash: hash.digest('hex'),
        rows: orders.map(rows => rows.length), selected: expected, validationUs: summary(validationUs),
        previous: report(previous), current: report(current),
    }));
} catch (error) {
    console.log(JSON.stringify({ status: 'failed', error: String(error) }));
    process.exitCode = 1;
} finally {
    await server.close();
}
