import { indexFeatures, reprojectBounds, type AutkId } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import type { FeatureCollection, LineString } from 'geojson';
import { airports, destinations, type TaxiZones } from '../autk-plot/reference-data';
import { onExampleDispose } from '../example';

export async function airportMap(zones: TaxiZones, pick: (key: number) => void, signal: AbortSignal) {
    const canvas = document.querySelector<HTMLCanvasElement>('#taxi-map')!;
    const map = new AutkMap(canvas, { crs: 'EPSG:3857', showUi: false, pickOn: 'both' });
    onExampleDispose(() => map.destroy());
    await map.init();
    signal.throwIfAborted();
    const byId = indexFeatures(zones);
    const byKey = new Map([...byId.values()].map(zone => [zone.properties.id, zone]));
    const keys = [...airports, ...destinations];
    for (const layer of ['city', 'choices']) {
        const features = zones.features.filter(f => keys.includes(f.properties.id) === (layer === 'choices'));
        map.loadCollection(layer, { collection: { ...zones, features }, type: 'polygons', sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo(layer, {
            showBorders: true, strokeColor: { r: 255, g: 255, b: 255, alpha: 1 },
            color: layer === 'city' ? { r: 211, g: 218, b: 225, alpha: 1 } : { r: 22, g: 117, b: 129, alpha: 1 },
            isClick: layer === 'choices', isHover: layer === 'choices',
        });
    }
    map.style.setHighlightColor('#ed9948');
    map.setTooltip('choices', id => byId.get(id)?.properties.name ?? null);
    let active: AutkId[] = [];
    map.events.on(MapEvent.CLICK, ({ kind, layerId, hit }) => {
        if (kind !== 'feature') return;
        if (layerId !== 'choices') return;
        const zone = hit == null ? undefined : byId.get(hit);
        if (zone) pick(zone.properties.id);
        map.setSelection('choices', active);
    });

    const anchors = [
        { key: 132, label: 'JFK' }, { key: 138, label: 'LGA' }, { key: 161, label: 'Midtown' },
        { key: 161, label: 'Center' }, { key: 162, label: 'East' }, { key: 163, label: 'North' },
        { key: 164, label: 'South' }, { key: 186, label: 'Penn' }, { key: 230, label: 'Times Sq' },
    ].map(({ key, label }) => {
        const node = document.createElement('span');
        node.className = 'place';
        node.textContent = label;
        canvas.parentElement!.append(node);
        return { detail: destinations.includes(key) && label !== 'Midtown', node, center: byKey.get(key)!.properties.center };
    });
    const zoom = document.querySelector<HTMLButtonElement>('#zoom')!;
    let previous = '';
    let close = false;
    let autoFit = true;
    function position() {
        for (const { node, center, detail } of anchors) {
            const point = map.lonLatToScreen(...center);
            node.hidden = !point || close !== detail;
            if (!point) continue;
            node.style.left = point[0] + 'px';
            node.style.top = point[1] - (node.textContent === 'Midtown' ? 22 : 0) + 'px';
        }
    }
    function fit() {
        const bounds = close ? [-74.002, 40.739, -73.963, 40.774] as const : [-74.018, 40.616, -73.737, 40.808] as const;
        map.fitBounds(reprojectBounds([...bounds], 'EPSG:4326', 'EPSG:3857'));
        position();
    }
    map.events.on(MapEvent.CAMERA, ({ source }) => {
        if (source === 'pointer') autoFit = false;
        position();
    });
    const resize = new ResizeObserver(() => autoFit ? fit() : position());
    resize.observe(canvas);
    onExampleDispose(() => {
        resize.disconnect();
        for (const { node } of anchors) node.remove();
    });
    zoom.addEventListener('click', () => {
        close = !close;
        if (previous) map.updateRenderInfo('links', { isSkip: close });
        autoFit = true;
        zoom.textContent = close ? 'Show airports' : 'Zoom to Midtown';
        document.querySelector('#map-hint')!.textContent = close
            ? 'Click a zone to filter. Click it again to show all six.'
            : 'Click an airport or a Midtown zone to filter trips.';
        fit();
    }, { signal });
    fit();

    return (airport: number, destination: number) => {
        const route = airport + '/' + destination;
        if (route === previous) return;
        if (previous) map.removeLayer('links');
        previous = route;
        const origin = byKey.get(airport)!;
        const targets = (destination ? [destination] : destinations).map(id => byKey.get(id)!);
        active = [origin.autkId, ...targets.map(t => t.autkId)];
        map.setSelection('choices', active);
        const links: FeatureCollection<LineString> = {
            type: 'FeatureCollection',
            features: targets.map(target => ({
                type: 'Feature',
                properties: { sourceAutkIds: [origin.autkId, target.autkId] },
                geometry: { type: 'LineString', coordinates: [origin.properties.center, target.properties.center] },
            })),
        };
        map.loadCollection('links', { collection: links, type: 'polylines', sourceCrs: 'EPSG:4326' });
        map.updateRenderInfo('links', {
            color: { r: 52, g: 81, b: 178, alpha: 1 }, opacity: 0.8, polylinesWidth: 65, isSkip: close,
        });
        map.draw();
    };
}
