import { examples } from '../catalog';

const lessons = examples.filter((e) => e.path.startsWith('src/autk-compute/'));

async function checkIndex() {
    const frame = document.createElement('iframe');
    frame.src = '/gallery/index.html?module=autk-compute';
    const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
    document.body.append(frame);
    try {
        await loaded;
        const page = frame.contentDocument!;
        const visible = () =>
            Array.from(page.querySelectorAll<HTMLElement>('li[data-id]:not([hidden])'), (item) => item.dataset.id);
        const filtered = visible();
        if (lessons.some((lesson) => !filtered.includes(lesson.id))) throw new Error('Missing Compute card');
        const search = page.querySelector<HTMLInputElement>('#example-search')!;
        search.value = 'k-means';
        search.dispatchEvent(new Event('input'));
        if (!visible().includes('A14') || visible().includes('A10')) throw new Error('Compute topic search');
    } finally {
        frame.remove();
    }
}

// Run the actual gallery pages so the test covers data loading, identity,
// shader execution, the result panel and the source shown to learners.
export async function runWebGpuCases() {
    await checkIndex();
    const passed: string[] = [];
    for (const example of lessons) {
        const frame = document.createElement('iframe');
        frame.width = '1200';
        frame.height = '900';
        frame.src = '/gallery/' + example.path;
        const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
        document.body.append(frame);
        try {
            await loaded;
            const page = frame.contentDocument!;
            const check = (ok: boolean, reason: string) => {
                if (!ok) throw new Error(example.id + ' · ' + reason);
            };
            async function ready() {
                const status = page.querySelector<HTMLElement>('[data-example-status]')!;
                for (let i = 0; i < 400 && status.dataset.state !== 'ready'; i++) {
                    if (status.dataset.state === 'error') throw new Error(example.id + ' · ' + status.textContent);
                    await new Promise((resolve) => setTimeout(resolve, 30));
                }
                check(status.dataset.state === 'ready', status.textContent!);
                return page.querySelector('#results strong')!.textContent!;
            }
            async function change(id: string, index = 1) {
                const select = page.querySelector<HTMLSelectElement>('#' + id)!;
                check(!select.disabled, id + ' is disabled');
                select.selectedIndex = index;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                return ready();
            }
            const initial = await ready();
            const code = page.querySelector('details.example-source') as HTMLDetailsElement;
            const shown = new Promise((resolve) => code.addEventListener('toggle', resolve, { once: true }));
            code.open = true;
            await shown;
            check(page.querySelector('.task-code')!.textContent!.length > 80, 'Missing API excerpt');
            check(code.textContent!.includes('@urban-toolkit/autk-compute'), 'Missing runnable source');
            const details = () => page.querySelector('#results dl')!.textContent;
            const rows = () => page.querySelectorAll('#results dd').length;
            const value = (s: string) => Number.parseFloat(s.replace(/[$,]/g, ''));
            switch (example.id) {
                case 'A10': {
                    check(initial === 'Blocked' && rows() > 1, 'Expected multiple distinct buildings');
                    const first = page.querySelector('#results dd')!.textContent;
                    await change('query');
                    check(
                        rows() === 1 && first === page.querySelector('#results dd')!.textContent,
                        'Nearest hit changed',
                    );
                    await change('height', 3);
                    await change('route');
                    check(['Blocked', 'Clear'].includes(await change('query', 2)) && rows() === 0, 'Any-hit query');
                    break;
                }
                case 'A11': {
                    const total = value(await change('season'));
                    const continuous = value(await change('measure'));
                    check(continuous > 0 && continuous <= total && total <= 360, 'Invalid shade duration');
                    break;
                }
                case 'A12': {
                    check(value(initial) > 0 && details()!.includes('%'), 'Missing pixel coverage');
                    await change('site');
                    await change('level');
                    await change('rank');
                    check(details()!.includes('/ 8'), 'Expected view counts');
                    break;
                }
                case 'A13': {
                    const cells = Array.from(page.querySelectorAll<HTMLButtonElement>('.grid button'));
                    check(cells.length === 72 && value(initial) === 1000, 'Missing crash records');
                    const before = details();
                    cells[0].click();
                    check(before !== details(), 'Cell selection');
                    const total = value(await change('metric'));
                    const bins = Array.from(page.querySelectorAll('.grid button'), (el) => Number(el.textContent));
                    check(
                        total === 653 && total === bins.reduce((a, b) => a + b, 0),
                        'Group total differs from the sample',
                    );
                    break;
                }
                case 'A14': {
                    check(rows() === 3 && value(initial) === 3, 'Cluster count');
                    await change('groups');
                    await change('fields');
                    check(rows() === 4 && details()!.includes('$'), 'Missing four fare profiles');
                    break;
                }
                case 'A15':
                    check(
                        value(initial) > 0 && value(initial) < value(await change('inputs')),
                        'Unexpected held-out fare errors',
                    );
                    break;
                case 'A16': {
                    check(value(initial) > value(await change('airport')), 'Airport means');
                    const single = await change('span');
                    check(single !== (await change('days')), 'Day selection');
                    break;
                }
                case 'A18': {
                    const best = value(await change('zone'));
                    const worst = value(await change('match'));
                    check(best <= 1 && best > worst && worst >= 0, 'Cosine similarity range');
                    break;
                }
                case 'A17': {
                    await change('period');
                    const single = details();
                    const share = await ready();
                    check(
                        share === (await change('rule')) && single !== details(),
                        'Overlapping credit must preserve union shade',
                    );
                }
            }
            passed.push(example.title);
        } finally {
            frame.remove();
        }
    }
    if (passed.length !== 9) throw new Error('Expected nine compute lessons');
    return { passed };
}
