import { examples } from '../catalog';

const lessons = examples.filter((e) => e.modules[0] === 'autk-compute');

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
        const filter = (id: string) => page.querySelector<HTMLButtonElement>(`[data-filter="${id}"]`)!.click();
        if (visible().length !== lessons.length || !visible().includes('A19')) throw new Error('Missing Compute card');
        filter('all');
        const groups = Array.from(page.querySelectorAll('.example-group'), (group) => group.id);
        const expected = ['autk-db', 'autk-compute', 'autk-map', 'autk-plot', 'autk-ui'];
        if (
            groups.join() !== expected.join() ||
            visible().length !== examples.length ||
            new Set(visible()).size !== examples.length
        )
            throw new Error('Expected one card per example across five modules');
        for (const [index, id] of expected.entries()) {
            filter(id);
            const cards = visible();
            const featured = examples.filter((item) => item.modules[0] === id);
            if (
                !cards.includes(['A01', 'A05', 'D07', 'P07', 'U02'][index]) ||
                cards.join() !== featured.map((item) => item.id).join() ||
                page.querySelector('.example-group:not([hidden])')?.id !== id
            )
                throw new Error('Incorrect featured module: ' + id);
        }
        filter('all');
        const search = page.querySelector<HTMLInputElement>('#example-search')!;
        search.value = 'autk-map autk-db';
        search.dispatchEvent(new Event('input'));
        if (!visible().includes('A01') || !visible().includes('D07')) throw new Error('Supporting module search');
        filter('autk-compute');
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
                return page.querySelector('#results strong')?.textContent ?? status.textContent!;
            }
            async function change(id: string, index = 1) {
                const select = page.querySelector<HTMLSelectElement>('#' + id)!;
                check(!select.disabled, id + ' is disabled');
                select.selectedIndex = index;
                select.dispatchEvent(new Event('change', { bubbles: true }));
                return ready();
            }
            const initial = await ready();
            check(page.querySelector('.introduction .eyebrow')?.textContent === 'autk-compute', 'Wrong module heading');
            for (const link of page.querySelectorAll<HTMLAnchorElement>('.example-learning li a')) {
                check(lessons.some(item => link.pathname.endsWith('/' + item.path)), 'Unrelated module');
            }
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
                case 'A05':
                case 'A06':
                case 'A07':
                case 'A08':
                    check(initial === 'Interactive map' && !!page.querySelector('canvas'), 'Map did not initialize');
                    break;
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
                        value(initial) < value(page.querySelector('#results dd')!.textContent!),
                        'Median fare baseline',
                    );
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
                case 'A20': {
                    const wide = value(await change('bandwidth', 2));
                    check(value(initial) > wide && wide > 0 && !!page.querySelector('#chart canvas'), 'KDE smoothing');
                    break;
                }
                case 'A21': {
                    check(value(initial) === 12 && value(await change('bridge')) === 18, 'Bridge detour');
                    check(value(await change('sources')) === 4, 'Nearest clinic');
                    break;
                }
                case 'A22': {
                    const baseline = value(page.querySelector('#results dd')!.textContent!);
                    check(value(initial) < baseline && value(initial) > 0, 'Logistic Brier score');
                    const ridge = await change('model');
                    check(value(ridge) < baseline && ridge !== initial, 'Ridge Brier score');
                    check((await change('predictors')) !== ridge, 'Peak hour predictor');
                    check(code.textContent!.includes('registerAlgorithm('),'Missing external scoring algorithm');
                    break;
                }
                case 'A19': {
                    check(initial === '0.7204' && details().includes('0.001'), 'Fare clustering or upper-tail p-value');
                    check((await change('links')) === '0.6386', 'Diagonal neighbors');
                    check((await change('measure')) === '0.5320', 'Duration clustering');
                    check((await change('links', 0)) === '0.6358', 'Edge neighbors');
                    check(!!page.querySelector('#chart svg, #chart canvas'), 'Missing spatial lag plot');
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
    if (passed.length !== lessons.length) throw new Error('Missing Compute lesson results');
    return { passed };
}
