import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { reserveAutkIds } from '@urban-toolkit/autk-core';
import { historyColorScale } from '../../../../src/chronicles/color';
import { renderMatrix } from '../../../../src/chronicles/matrix';
import { parseManifest, parsePulseDataset } from '../../../../src/pulse/data';
import { UrbanPulsePlots } from '../../../../src/pulse/plot';
import { PulseIndex } from '../../../../src/pulse/selection';

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const noop = () => {};

async function measure(update: (i: number) => void, check: (i: number) => boolean) {
    const samples = [];
    for (let i = 0; i < 110; i++) {
        await frame();
        const start = performance.now();
        update(i);
        await frame();
        const elapsed = performance.now() - start;
        if (!check(i)) throw new Error('Incorrect highlight at trial ' + i);
        if (i >= 10) samples.push(elapsed);
    }
    const sorted = [...samples].sort((a, b) => a - b);
    return { p50: sorted[49], p95: sorted[94], samples };
}

async function runWebGpuCases() {
    reserveAutkIds(10000);
    const read = async (name: string) => (await fetch('/usecases/public/data/pulse/' + name)).json();
    const manifest = parseManifest(await read('manifest.json'));
    const pulses = (await Promise.all(manifest.datasets.map(async dataset =>
        parsePulseDataset(dataset, await read(dataset.pulseFile))))).flat();
    const host = document.body.appendChild(document.createElement('div'));
    host.style.width = '540px';
    const add = () => host.appendChild(document.createElement('div'));
    const rankHosts = { hour: add(), dayOfWeek: add(), month: add() };
    const plots = new UrbanPulsePlots({ rankHosts, beatHost: add(), similarityHost: add() },
        { onRankSelection: noop, onSimilaritySelection: noop, onHover: noop, onBeatClick: noop }, new PulseIndex(pulses));
    try {
        plots.renderRankPlots(pulses, new Map(manifest.datasets.map(d => [d.id, d.shortLabel])), new Set());
        const rows = [0, pulses.length - 1];
        const selections = rows.map(i => new Set([pulses[i].id]));
        const marks = Object.values(rankHosts).map(element => {
            const circles = element.querySelectorAll('circle.autkMark');
            return rows.map(i => ({ node: circles[i], fill: getComputedStyle(circles[i]).fill }));
        });
        const rankMs = await measure(i => plots.setOverviewSelection(selections[i % 2]),
            i => marks.every(pair => pair.every(({ node, fill }, j) => (getComputedStyle(node).fill !== fill) === (i % 2 === j))));
        const viewport = add();
        viewport.style.height = '360px';
        const target = viewport.appendChild(document.createElement('div'));
        const matrix = renderMatrix(target, Array.from({ length: 32 }, (_, i) => ({
            id: String(i), label: String(i), history: [], open: noop,
        })).reverse(), {
            heading: 'Block', viewport, controls: target, note: add(), additionalResizeTarget: target,
            years: [2020, 2021], year: 2021, selected: null, sortYear: 2020, ascending: true,
            value: row => Number(row.id), baseline: () => null, format: String,
            colorMap: historyColorScale(true, [0, 31]).config, lineages: new Map(), groupColors: new Map(),
            toggleSeries: noop, hover: noop, select: noop, selectYear: noop, sort: noop,
        });
        try {
            const key = (i: number) => i % 2 ? '0' : '31';
            const matrixMs = await measure(i => matrix.setSelection(key(i)),
                i => target.querySelector<SVGRectElement>('.autkPartial')?.dataset.matrixKey === 'cell:' + key(i) + ':2021');
            return { status: 'passed', viewport: [innerWidth, innerHeight], pulses: pulses.length, rankMs, matrixMs };
        } finally {
            matrix.dispose();
        }
    } finally {
        plots.destroy();
        host.remove();
    }
}

test('identity updates', gpuCase(runWebGpuCases));
