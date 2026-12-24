import { test } from 'vitest';
import { gpuCase } from '../../../../../test/fixtures/webgpu';
import { reserveAutkIds } from '@urban-toolkit/autk-core';
import { measure, noop } from '../../../fixtures/identity-updates';
import { historyColorScale } from '../../../../src/chronicles/color';
import { renderMatrix } from '../../../../src/chronicles/matrix';

async function runWebGpuCases() {
    reserveAutkIds(10000);
    const host = document.body.appendChild(document.createElement('div'));
    host.style.width = '540px';
    const add = () => host.appendChild(document.createElement('div'));
    try {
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
            return { status: 'passed', viewport: [innerWidth, innerHeight], matrixMs };
        } finally {
            matrix.dispose();
        }
    } finally {
        host.remove();
    }
}

test('Urban Chronicles identity updates', gpuCase(runWebGpuCases));
