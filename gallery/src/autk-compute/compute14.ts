import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ColorMapDomainStrategy, indexFeatures, reprojectBounds, type AutkId, type ColorMapConfig } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { AutkPlot, PlotEvent } from '@urban-toolkit/autk-plot';
import { setExampleState } from '../example';
import { choice, data, host, study } from './study';
import { adjacentCells, taxiCells } from './taxi-cells';

const ramp = ['#fff3ac', '#68cead', '#199798', '#23618c', '#302364'] as const;
const text = (id: string, value: string) => { document.getElementById(id)!.textContent = value; };
const clear = document.querySelector<HTMLButtonElement>('#clear')!;
const outlines = document.querySelector<SVGSVGElement>('#outlines')!;

study(async signal => {
    const [csv, boundaries] = await Promise.all([data('manhattan-taxi-trips.csv'), data('nyc-boroughs.geojson')]);
    signal.throwIfAborted();
    const collection = taxiCells(csv);
    const byId = indexFeatures(collection);
    const engine = new AutkComputeEngine();
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    let plot: AutkPlot | undefined;
    signal.addEventListener('abort', () => { plot?.destroy(); map.destroy(); }, { once: true });
    await map.init();
    signal.throwIfAborted();
    map.loadCollection('boroughs', { collection: JSON.parse(boundaries), type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('boroughs', {
        color: { r: 247, g: 246, b: 241, alpha: 1 }, isClick: false, isHover: false,
        strokeColor: { r: 179, g: 193, b: 199, alpha: 1 }, showBorders: true,
    });
    map.loadCollection('cells', { collection, type: 'polygons', sourceCrs: 'EPSG:4326' });
    map.updateRenderInfo('cells', {
        isClick: true, isHover: true, showBorders: true, strokeColor: { r: 255, g: 255, b: 255, alpha: 1 },
    });
    map.style.setHighlightColor('#e95d22');
    map.style.setHoverColor('#fc9d26');
    document.getElementById('scale')!.style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';

    let selected: AutkId | undefined;
    let field: 'fare' | 'minutes' = 'fare';
    const edges = adjacentCells(collection, false);
    const corners = adjacentCells(collection, true);
    let neighbors = edges;
    const mean = (id: AutkId) => byId.get(id)!.properties[field];
    const format = (value: number) => field === 'fare' ? '$' + value.toFixed(2) : value.toFixed(2) + ' min';

    // Average the same adjacent cell means used by Moran's row-standardized weights.
    function nearby(ids: AutkId[]) {
        return ids.reduce((sum, id) => sum + mean(id), 0) / ids.length;
    }

    // Outline the neighborhood without replacing the colors of the adjacent cells.
    function outline() {
        const ids = selected === undefined ? [] : neighbors.get(selected)!;
        outlines.replaceChildren(...ids.flatMap(id => {
            const ring = byId.get(id)!.geometry.coordinates[0];
            const points = ring.map(([x, y]) => map.lonLatToScreen(x, y));
            if (points.some(p => !p)) return [];
            const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            polygon.setAttribute('points', points.map(p => p!.join(',')).join(' '));
            return polygon;
        }));
    }

    const bounds = reprojectBounds([-74.024, 40.696, -73.936, 40.82], 'EPSG:4326', 'EPSG:3857');
    let autoFit = true;
    function reset() { autoFit = true; map.fitBounds(bounds); }
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
        outline();
    });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); else outline(); });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    document.getElementById('reset')!.addEventListener('click', reset, { signal });
    reset();

    function describe(id?: AutkId) {
        const p = id === undefined ? undefined : byId.get(id)?.properties;
        const ids = id === undefined ? [] : neighbors.get(id)!;
        text('cell', p ? 'Cell ' + p.cell : 'Hover or select a cell');
        text('trips', p ? String(p.trips) : '—');
        text('mean', p ? format(p[field]) : '—');
        text('neighbors', p ? ' · ' + ids.length + (ids.length === 1 ? ' neighbor' : ' neighbors') : '');
        text('nearby', ids.length ? format(nearby(ids)) : '—');
        text('hint', p && !ids.length ? 'Isolated cell · Included in Moran’s I, omitted from the plot.' :
            selected === undefined ? 'Click a cell or dot to outline neighboring cells.' :
            'Orange marks the selected cell. Purple outlines its neighbors.');
    }

    function select(id?: AutkId) {
        selected = id;
        const selection = id === undefined ? [] : [id];
        clear.disabled = id === undefined;
        map.setSelection('cells', selection);
        map.draw();
        plot?.setSelection(selection);
        const ids = id === undefined ? [] : neighbors.get(id)!;
        plot?.setAnnotations(id !== undefined && ids.length ? [{
            id: 'selected', type: 'point', x: mean(id), y: nearby(ids), color: '#e95d22',
        }] : []);
        outline();
        describe(id);
    }
    clear.addEventListener('click', () => select(), { signal });
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId === 'cells') select(hit == null || hit === selected ? undefined : hit);
    });
    map.events.on(MapEvent.HOVER, ({ kind, source, layerId, selection }) => {
        if (kind !== 'feature') return;
        if (source !== 'pointer' || layerId !== 'cells') return;
        plot?.setHover(selection);
        if (selected === undefined) describe(selection[0]);
    });

    return async () => {
        const measure = choice('measure') === 'Fare' ? 'fare' : 'minutes';
        const graph = choice('links') === 'Edges and corners' ? corners : edges;
        const { metrics } = await engine.run({
            algorithm: 'moran-i', collection, attributes: [measure],
            weights: { neighbors: graph },
            parameters: { permutations: 999, seed: 73, alternative: 'greater' },
            signal,
        });
        signal.throwIfAborted();
        field = measure;
        neighbors = graph;
        const features = collection.features.flatMap(f => {
            const ids = neighbors.get(f.autkId)!;
            return ids.length ? [{ ...f, properties: { ...f.properties, nearby: nearby(ids) } }] : [];
        });
        const values = collection.features.map(f => mean(f.autkId));
        const domain = [Math.min(...values), Math.max(...values)];
        const colorMap: ColorMapConfig = {
            type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: domain },
        };
        map.updateColorMap('cells', { colorMap });
        map.updateThematic('cells', { collection, property: 'properties.' + field });
        map.updateRenderInfo('cells', { isColorMap: true });
        text('map-title', field === 'fare' ? 'Mean fare by pickup cell' : 'Mean trip duration');
        text('low', format(domain[0]));
        text('high', format(domain[1]));
        text('index', Number(metrics.moranI).toFixed(4));
        text('probability', Number(metrics.pValue).toFixed(3));
        text('expected', Number(metrics.expected).toFixed(4));
        const isolated = collection.features.length - features.length;
        text('plotted', features.length + ' dots · ' + isolated + ' isolated');
        const unit = field === 'fare' ? 'USD' : 'min';
        const extent: [number, number] = [Math.floor(domain[0] - 0.3), Math.ceil(domain[1] + 0.3)];
        plot?.destroy();
        plot = new AutkPlot(host(), {
            type: 'scatterplot', collection: { type: 'FeatureCollection', features },
            width: 'auto', height: 324, margins: { top: 16, left: 52, right: 16, bottom: 51 },
            attributes: { axis: [field, 'nearby'], color: field },
            labels: { title: ' ', axis: ['Cell mean (' + unit + ')', 'Neighbor mean (' + unit + ')'] },
            scales: { x: { domain: extent }, y: { domain: extent } },
            style: { radius: 4, colorMap },
            events: [PlotEvent.CLICK, PlotEvent.HOVER],
        });
        plot.events.on(PlotEvent.HOVER, ({ selection }) => {
            map.setHover('cells', selection);
            if (selected === undefined) describe(selection[0]);
        });
        plot.events.on(PlotEvent.CLICK, ({ datum }) => {
            const id = datum?.autkIds?.[0];
            select(id === selected ? undefined : id);
        });
        select(selected);
        setExampleState('ready', collection.features.length + ' cells');
    };
});
