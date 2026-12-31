import { ComputeRender, type RenderObjectMetric } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, ensureAutkIds, pointInGeometry, type AutkId } from '@urban-toolkit/autk-core';
import { onExampleDispose, runExample, setExampleState } from '../example';
import { downtown, points, position } from './downtown';

const directions = 8;
const tileSize = 256;
const sites: Record<string, [number, number]> = {
    'Bowling Green': [-74.0134, 40.7049],
    'Battery Park': [-74.0164, 40.7033],
    'Pier 11': [-74.00594, 40.70323],
};

const scale = [
    { min: 0, label: 'None', color: '#abbcc9' },
    { min: 100 / (directions * tileSize * tileSize), label: '<1%', color: '#ffdf60' },
    { min: 1, label: '1–5%', color: '#a6d64b' },
    { min: 5, label: '5–10%', color: '#3dbd91' },
    { min: 10, label: '10–15%', color: '#05847e' },
    { min: 15, label: '15%+', color: '#153e56' },
] as const;

function band(percent: number) {
    return scale.find((_, i) => !scale[i + 1] || percent < scale[i + 1].min)!;
}

async function main() {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    onExampleDispose(() => lifetime.abort());
    const city = await downtown(signal, { context: ['surface', 'parks', 'water'] });
    const { map } = city;
    const blocks = ensureAutkIds(city.layers[0].collection);
    map.fitBounds(undefined, { height: 417 });
    map.style.setHighlightColor('#ed7534');
    map.updateRenderInfo('blocks', { isClick: false });
    map.updateColorMap('blocks', {
        colorMap: {
            type: 'categorical', colors: scale.map(entry => entry.color),
            domainSpec: { type: ColorMapDomainStrategy.USER, params: scale.map(entry => entry.label) },
        },
    });
    const legend = document.querySelector('#scale')!;
    legend.replaceChildren();
    for (const entry of scale) {
        const item = document.createElement('span');
        item.textContent = entry.label;
        item.style.borderColor = entry.color;
        legend.append(item);
    }
    const site = document.querySelector<HTMLSelectElement>('#site')!;
    const level = document.querySelector<HTMLSelectElement>('#level')!;
    const count = document.querySelector('#results strong')!;
    const summary = document.querySelector('#results p')!;
    const hint = document.querySelector<HTMLElement>('#hint')!;
    let marked = false;
    const render = new ComputeRender();
    const table = document.querySelector<HTMLTableElement>('#ranking')!;
    const body = table.tBodies[0];
    const headers = table.querySelectorAll<HTMLButtonElement>('thead button');
    let buildings: RenderObjectMetric[] = [];
    let metric = 'coverage';
    let descending = true;

    let selected: AutkId | undefined;
    let location: [number, number] | undefined;
    let request = 0;

    function select(building: RenderObjectMetric, button: HTMLButtonElement) {
        selected = selected === building.autkId ? undefined : building.autkId;
        body.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
        button.setAttribute('aria-pressed', String(selected !== undefined));
        map.setSelection('blocks', selected === undefined ? [] : [selected]);
        map.draw();
    }

    function rank() {
        for (const button of headers) {
            const heading = button.closest('th')!;
            if (button.id === metric) heading.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
            else heading.removeAttribute('aria-sort');
        }
        buildings.sort((a, b) => {
            const pixels = b.coverage!.visiblePixels - a.coverage!.visiblePixels;
            const views = b.sampleRatio - a.sampleRatio;
            const difference = metric === 'coverage' ? pixels : views;
            return (descending ? difference : -difference) || pixels;
        });

        body.replaceChildren();
        for (const building of buildings) {
            const row = body.insertRow();
            const button = document.createElement('button');
            button.textContent = city.name(building.autkId);
            button.setAttribute('aria-pressed', String(selected === building.autkId));
            row.insertCell().append(button);
            const percent = 100 * building.coverage!.fraction;
            const coverage = row.insertCell();
            const swatch = document.createElement('i');
            swatch.style.background = band(percent).color;
            coverage.append(swatch, percent < 0.1 ? '<0.1%' : percent.toFixed(1) + '%');
            row.insertCell().textContent = Math.round(building.sampleRatio * directions) + ' / ' + directions;
            row.onclick = () => select(building, button);
        }
        table.parentElement!.scrollTop = 0;
    }

    for (const button of headers) {
        button.addEventListener('click', () => {
            descending = metric !== button.id || !descending;
            metric = button.id;
            rank();
        }, { signal });
    }

    async function update(version: number) {
        selected = undefined;
        map.setSelection('blocks', []);
        body.replaceChildren();
        table.hidden = true;
        count.textContent = '';
        summary.textContent = '';
        hint.hidden = !!location;
        document.querySelector('.data-note')!.textContent = location
            ? 'Select a row to highlight a building'
            : 'Eight overlapping views per point';
        if (marked) map.updateRenderInfo('sites', { isSkip: true });
        map.updateRenderInfo('blocks', { isColorMap: false });
        map.draw();
        if (!location) {
            setExampleState('ready', 'Click an open spot on the map or choose a viewpoint above.');
            return;
        }

        const eye = position(...location, Number.parseInt(level.value, 10));
        setExampleState('loading', 'Measuring coverage…');
        const result = await render.run({
            layers: city.layers,
            coordinateOrigin: city.coordinateOrigin,
            viewpoints: { collection: points([eye]), sampling: { directions, pitchDeg: 15 } },
            camera: { fov: 90 },
            tileSize,
            aggregation: { type: 'objects', coverage: 'tile-pixels' },
        });
        if (signal.aborted || version !== request) return;
        buildings = Object.values(result.features[0].properties!.compute.render.objects);
        const coverage = new Map(buildings.map(b => [b.autkId, b.coverage!.fraction]));
        const collection = {
            ...blocks,
            features: blocks.features.map(f => ({
                ...f, properties: { ...f.properties, coverage: band(100 * (coverage.get(f.autkId) ?? 0)).label },
            })),
        };
        map.updateThematic('blocks', { collection, property: 'properties.coverage' });
        map.updateRenderInfo('blocks', { isColorMap: true });
        city.mark([eye]);
        marked = true;
        map.updateRenderInfo('sites', { pointSize: 21 });
        map.draw();
        rank();
        table.hidden = !buildings.length;
        count.textContent = String(buildings.length);
        summary.textContent = 'buildings visible from ' + (site.value === 'map' ? 'this point' : site.value);
        setExampleState('ready', 'Click another open spot to move the observer.');
    }

    function refresh() {
        const version = ++request;
        void update(version).catch(error => {
            if (signal.aborted || version !== request) return;
            console.error(error);
            setExampleState('error', 'Could not measure coverage. Choose another point.');
        });
    }
    site.addEventListener('change', () => {
        location = sites[site.value];
        refresh();
    }, { signal });
    level.addEventListener('change', refresh, { signal });

    // Observe gestures before the map consumes pointer events for panning.
    const canvas = map.canvas;
    let start: PointerEvent | undefined;
    window.addEventListener('pointerdown', event => {
        start = event.target === canvas && event.isPrimary && event.button === 0 ? event : undefined;
    }, { capture: true, signal });
    window.addEventListener('pointermove', event => {
        if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5) start = undefined;
    }, { capture: true, signal });
    window.addEventListener('pointerup', event => {
        if (!start || start.pointerId !== event.pointerId) return;
        start = undefined;
        if (event.target !== canvas) return;
        const box = canvas.getBoundingClientRect();
        const hit = map.screenToLonLat(event.clientX - box.left, event.clientY - box.top);
        if (!hit || hit[0] < -74.019 || hit[0] > -74.003 || hit[1] < 40.700 || hit[1] > 40.714) {
            setExampleState('ready', 'Choose a point within the Manhattan extract.');
            return;
        }
        const [x, y] = position(...hit, 0);
        if (blocks.features.some(f => pointInGeometry([x, y], f.geometry))) {
            setExampleState('ready', 'Choose an open spot outside a building.');
            return;
        }
        site.value = 'map';
        location = hit;
        refresh();
    }, { capture: true, signal });
    site.value = '';
    site.disabled = level.disabled = false;
    await update(++request);
}

void runExample(main, true);
