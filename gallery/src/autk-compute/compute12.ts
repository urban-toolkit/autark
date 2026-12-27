import { ComputeRaycast, GpuWorkspace, type RaycastOptions, type Vector3 } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, indexFeatures, resolveBuildingParts, type AutkId } from '@urban-toolkit/autk-core';
import { setExampleState } from '../example';
import { downtown } from './downtown';
import { choice, study } from './study';
import { shores, streetObservers } from './waterfront';

const colors = ['#becbd4', '#ffcc78', '#fa8944', '#d63f28', '#8a153b'] as const;
const percent = (value: number) => value.toFixed(1) + '%';

study(async (signal) => {
    const city = await downtown(signal, { workspace: 'waterfront', context: ['surface', 'parks', 'water'] });
    const { map } = city;
    const blocks = city.layers[0].collection;
    const byId = indexFeatures(blocks);
    function label(id: AutkId) {
        // A merged OSM feature can contain several named buildings.
        const building = byId.get(id)!;
        if (building.properties?.name) return city.name(id);
        const names = new Set(resolveBuildingParts(building).map(p => p.properties.name).filter(Boolean));
        return names.size === 1 ? String([...names][0]) : city.name(id);
    }
    const origins = streetObservers(city.roads);
    const scene = await new ComputeRaycast().prepare(city);
    if (signal.aborted) {
        await scene.dispose();
        throw signal.reason;
    }
    signal.addEventListener('abort', () => void scene.dispose(), { once: true });
    map.style.setHighlightColor('#6531ce');
    map.updateRenderInfo('blocks', { isClick: false });
    const resize = new ResizeObserver(() => map.fitBounds(undefined, { height: 417 }));
    resize.observe(map.canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });

    // Accumulate one batch per target, retaining each building at most once per ray.
    async function trace(targets: Vector3[], query: RaycastOptions['query']) {
        const result = await GpuWorkspace.run(async gpu => {
            const counts = await scene.createFeatureCounts(gpu);
            for (const target of targets) {
                await counts.add({ origins, sampling: { type: 'target', target }, query, signal });
            }
            return counts.read();
        }, signal);
        if (result.truncated) throw new Error('Increase maxHits before ranking buildings.');
        return result;
    }

    async function analyze(targets: Vector3[]) {
        const first = await trace(targets, { type: 'closest' });
        const all = await trace(targets, { type: 'all', distinctBy: 'feature', maxHits: 64 });
        const rays = origins.features.length * targets.length;
        const nearest = new Map(first.features.map(f => [f.autkId, f.value]));
        const scores = all.features.map(({ autkId, value }) => ({
            autkId, first: 100 * nearest.get(autkId)! / rays, all: 100 * value / rays,
        }));
        return { scores, rays, blocked: all.blockedCount };
    }

    const cache = new Map<string, Awaited<ReturnType<typeof analyze>>>();
    const body = document.querySelector<HTMLTableSectionElement>('#ranking tbody')!;
    document.querySelector<HTMLElement>('#ramp')!.style.background = 'linear-gradient(to right, ' + colors.join(',') + ')';

    function highlight(id?: AutkId) {
        map.setSelection('blocks', id === undefined ? [] : [id]);
        map.draw();
    }

    return async () => {
        const shore = choice('shore');
        const targets = shores[shore];
        if (!cache.has(shore)) cache.set(shore, await analyze(targets));
        signal.throwIfAborted();
        const { scores, rays, blocked } = cache.get(shore)!;
        const metric = choice('rule') === 'First blocker' ? 'first' : 'all';
        const leaders = scores.filter(s => s[metric] > 0).sort((a, b) => b[metric] - a[metric]).slice(0, 6);
        const max = leaders[0]?.[metric] ?? 1;
        const shares = new Map(scores.map(s => [s.autkId, s[metric]]));
        for (const f of blocks.features) f.properties!.share = shares.get(f.autkId) ?? 0;
        map.updateColorMap('blocks', {
            colorMap: { type: 'sequential', colors, domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, max] } },
        });
        map.updateThematic('blocks', { collection: blocks, property: 'properties.share' });
        map.updateRenderInfo('blocks', { isColorMap: true });
        city.mark(targets.map(target => [...target]));
        map.updateRenderInfo('sites', { pointSize: 20, isClick: false });
        highlight();

        document.querySelector('#results strong')!.textContent = percent(100 * blocked / rays);
        document.querySelector('#max')!.textContent = percent(max);
        document.querySelector('#scale-title')!.textContent = choice('rule') + ' · share of all rays';
        for (const th of document.querySelectorAll('#ranking th[data-key]')) {
            if (th.getAttribute('data-key') === metric) th.setAttribute('aria-sort', 'descending');
            else th.removeAttribute('aria-sort');
        }
        let selected: AutkId | undefined;
        body.replaceChildren();
        for (const { autkId, first, all } of leaders) {
            const row = body.insertRow();
            const button = document.createElement('button');
            button.textContent = label(autkId);
            button.setAttribute('aria-pressed', 'false');
            row.insertCell().append(button);
            row.insertCell().textContent = percent(first);
            row.insertCell().textContent = percent(all);
            row.onpointerenter = () => highlight(autkId);
            row.onpointerleave = () => highlight(selected);
            row.onclick = () => {
                selected = selected === autkId ? undefined : autkId;
                body.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
                button.setAttribute('aria-pressed', String(selected !== undefined));
                highlight(selected);
            };
        }
        setExampleState('ready', origins.features.length.toLocaleString('en-US') + ' street points × ' +
            targets.length + ' targets · ' + rays.toLocaleString('en-US') + ' rays');
    };
});
