import { ColorMapDomainStrategy, ensureAutkIds, reprojectBounds, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import { setExampleState } from '../example';
import { pharmacyRoutes } from './pharmacy-routes';
import { choice, data, study } from './study';

const crs = 'EPSG:32633';
const ramp = ['#098464', '#15969d', '#287cc0', '#584799', '#32165e'] as const;
const element = (id: string) => document.getElementById(id)!;
const count = (value: number) => value.toLocaleString('en-US');
const meters = (value: number) => value.toFixed(1) + ' m';

study(async signal => {
    const [graph, context] = await Promise.all([
        data('salzburg-junctions.geojson').then(json => pharmacyRoutes(JSON.parse(json), signal)),
        data('salzburg-context.geojson'),
    ]);
    signal.throwIfAborted();
    const { open, closed, pharmacies, switches } = graph;
    const canvas = document.querySelector('canvas')!;
    const map = new AutkMap(canvas, { crs, showUi: false, pickOn: 'both' });
    signal.addEventListener('abort', () => map.destroy(), { once: true });
    await map.init();
    signal.throwIfAborted();
    const sourceCrs = 'EPSG:4326';
    const background = ensureAutkIds(JSON.parse(context) as FeatureCollection<Polygon | MultiPolygon, { layer: string }>);
    for (const type of ['surface', 'parks', 'water'] as const) {
        const features = background.features.filter(f => f.properties.layer === type);
        map.loadCollection(type, { collection: { ...background, features }, type, sourceCrs });
    }
    map.loadCollection('streets', { type: 'polylines', collection: graph.streets, sourceCrs });
    map.updateRenderInfo('streets', {
        polylinesWidth: 6, color: { r: 196, g: 202, b: 207, alpha: 1 }, isClick: false, isHover: false,
    });
    map.loadCollection('junctions', { collection: open.points, type: 'points', sourceCrs });
    map.updateColorMap('junctions', { colorMap: {
        type: 'sequential', colors: ramp, domainSpec: { type: ColorMapDomainStrategy.USER, params: [0, 2000] },
    } });
    map.updateRenderInfo('junctions', { pointSize: 9, isClick: true, isHover: true, isColorMap: true });
    map.style.setHoverColor('#ed701a');
    map.style.setHighlightColor('#d34b13');
    element('scale').style.background = 'linear-gradient(to right, ' + ramp.join(',') + ')';
    element('longer').textContent = count(graph.longer);
    element('changed').textContent = count(switches.length);

    const next = document.querySelector<HTMLButtonElement>('#next')!;
    const clear = document.querySelector<HTMLButtonElement>('#clear')!;
    const line = document.querySelector<SVGPolylineElement>('#route')!;
    const crossing = document.querySelector<SVGPolylineElement>('#crossing')!;
    let active = open;
    let selected: AutkId | undefined;
    let route: Position[] = [];
    const badges = pharmacies.map(f => {
        const label = document.createElement('span');
        label.className = 'pharmacy';
        label.textContent = f.properties.name!.split(' ')[0];
        canvas.parentElement!.append(label);
        return { label, point: f.geometry.coordinates };
    });
    const project = ([lon, lat]: Position) => map.lonLatToScreen(lon, lat);
    function positions(path: Position[]) {
        const points = path.map(project);
        return points.some(p => !p) ? '' : points.map(p => p!.join(',')).join(' ');
    }
    function overlay() {
        crossing.setAttribute('points', positions(graph.bridge));
        line.setAttribute('points', positions(route));
        const origin = route.length ? project(route[0]) : null;
        const pin = element('origin');
        pin.hidden = !origin;
        if (origin) {
            pin.style.left = origin[0] + 'px';
            pin.style.top = origin[1] + 'px';
        }
        for (const { label, point } of badges) {
            const xy = project(point);
            label.hidden = !xy;
            if (!xy) continue;
            label.style.left = xy[0] + 'px';
            label.style.top = xy[1] + 'px';
        }
    }

    function inspect(id?: AutkId) {
        selected = id;
        route = id === undefined ? [] : active.route(id);
        clear.hidden = id === undefined;
        next.textContent = id === undefined ? 'Show a changed route' : 'Next changed route';
        element('scope').textContent = id === undefined ? 'Nearest pharmacy' : 'Selected junction';
        element('note').textContent = id === undefined ? 'Junctions closest to each pharmacy' :
            'Extra distance with closure · +' + meters(graph.increase(id));
        const rows = element('rows');
        rows.replaceChildren();
        function add(label: string, name: string, metric: string, highlight: boolean) {
            const row = document.createElement('div');
            const caption = document.createElement('span');
            const title = document.createElement('b');
            const value = document.createElement('strong');
            caption.textContent = label;
            title.textContent = name;
            value.textContent = metric;
            row.classList.toggle('active', highlight);
            row.append(caption, title, value);
            rows.append(row);
        }
        if (id === undefined) {
            for (const pharmacy of pharmacies) {
                const total = [...active.nearest.values()].filter(f => f === pharmacy).length;
                add(active === open ? 'Bridge open' : 'Bridge closed', pharmacy.properties.name!, count(total), false);
            }
        } else {
            for (const scenario of [open, closed]) {
                add(scenario === open ? 'Bridge open' : 'Bridge closed', scenario.nearest.get(id)!.properties.name!,
                    meters(scenario.distance(id)), scenario === active);
            }
        }
        map.setSelection('junctions', id === undefined ? [] : [id]);
        overlay();
        map.draw();
    }

    const bounds = reprojectBounds([13.031, 47.793, 13.059, 47.811], 'EPSG:4326', crs);
    let autoFit = true;
    function reset() { autoFit = true; map.fitBounds(bounds); }
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
        overlay();
    });
    const resize = new ResizeObserver(() => { if (autoFit) reset(); overlay(); });
    resize.observe(canvas);
    signal.addEventListener('abort', () => resize.disconnect(), { once: true });
    element('reset').addEventListener('click', reset, { signal });
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId === 'junctions') inspect(hit == null || hit === selected ? undefined : hit);
    });
    clear.addEventListener('click', () => inspect(), { signal });
    next.addEventListener('click', () => {
        const index = selected === undefined ? -1 : switches.indexOf(selected);
        if (!autoFit) reset();
        inspect(switches[(index + 1) % switches.length]);
    }, { signal });
    reset();
    next.disabled = false;
    return async () => {
        active = choice('bridge') === 'Open' ? open : closed;
        crossing.classList.toggle('closed', active === closed);
        map.updateThematic('junctions', { collection: active.points, property: 'properties.compute.distance' });
        inspect(selected);
        setExampleState('ready', count(active.nearest.size) + ' junctions');
    };
});
