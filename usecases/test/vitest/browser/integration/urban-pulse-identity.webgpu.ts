import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { reserveAutkIds } from '@urban-toolkit/autk-core';
import { measure, noop } from '../../../fixtures/identity-updates';
import { parseManifest, parsePulseDataset } from '../../../../src/pulse/data';
import { UrbanPulsePlots } from '../../../../src/pulse/plot';
import { PulseIndex } from '../../../../src/pulse/selection';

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
        return { status: 'passed', viewport: [innerWidth, innerHeight], pulses: pulses.length, rankMs };
    } finally {
        plots.destroy();
        host.remove();
    }
}

test('Urban Pulse identity updates', gpuCase(runWebGpuCases));
