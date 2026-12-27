// From the repository root, run node gallery/scripts/prepare-salzburg.mjs with osmium installed.
// Source: salzburg.osm.pbf © OpenStreetMap contributors, https://www.openstreetmap.org/copyright.
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { area, bboxClip, bboxPolygon, featureCollection, point, polygon } from '@turf/turf';
import { lonLatToCrs } from '@urban-toolkit/autk-core';

const pbf = 'gallery/public/data/salzburg.osm.pbf';
const osmium = (...args) => execFileSync('osmium', args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
const bounds = [13.031, 47.793, 13.059, 47.811];
const bridge = 'w28481471';
const pharmacies = new Map([['n795594662', 'Riedenburg Apotheke'], ['n1941619211', 'Salvator Apotheke']]);
const roads = new Set(['footway', 'pedestrian', 'path', 'living_street', 'steps', 'residential',
    'unclassified', 'tertiary', 'secondary', 'primary', 'service', 'cycleway']);
const coordinates = new Map(), projected = new Map(), graph = new Map(), banks = new Map();
function length(a, b) {
    const [x, y] = projected.get(a), [u, v] = projected.get(b);
    return Math.hypot(x - u, y - v);
}
function connect(a, b, crossing) {
    if (!graph.has(a)) graph.set(a, new Map());
    graph.get(a).set(b, crossing);
}

// Retain shared OSM node IDs, including grade-separated crossings without a junction.
for (const line of osmium('cat', pbf, '-f', 'opl').split('\n')) {
    const parts = line.split(' ');
    const key = parts[0];
    if (key.startsWith('n')) {
        const x = Number(parts.at(-2).slice(1)), y = Number(parts.at(-1).slice(1));
        coordinates.set(key, [x, y]);
        if (x > bounds[0] && x < bounds[2] && y > bounds[1] && y < bounds[3])
            projected.set(key, lonLatToCrs('EPSG:32633', x, y));
    }
    if (!key.startsWith('w')) continue;
    const refs = parts.at(-1).slice(1).split(',');
    if (key === 'w86307225' || key === 'w747253558') banks.set(key, refs.map(id => coordinates.get(id)));
    const tags = Object.fromEntries(parts[7].slice(1).split(',').map(tag => tag.split('=')));
    if (!roads.has(tags.highway) || tags.area === 'yes' || ['no', 'private', 'use_sidepath'].includes(tags.foot) ||
        ['no', 'private', 'customers'].includes(tags.access) ||
        (tags.highway === 'cycleway' && !['yes', 'designated', 'permissive'].includes(tags.foot))) continue;
    for (let i = 1; i < refs.length; i++) {
        const a = refs[i - 1], b = refs[i];
        if (!projected.has(a) || !projected.has(b) || a === b) continue;
        connect(a, b, key === bridge);
        connect(b, a, key === bridge);
    }
}

const sources = new Map();
for (const [poi, name] of pharmacies) {
    const closest = [...graph.keys()].reduce((a, b) => length(a, poi) < length(b, poi) ? a : b);
    if (length(closest, poi) > 15) throw new Error('Check the network access point for ' + name);
    sources.set(closest, name);
}
const connected = new Set([sources.keys().next().value]);
for (const node of connected) for (const next of graph.get(node).keys()) connected.add(next);
if (![...sources.keys()].every(key => connected.has(key))) throw new Error('Disconnected pharmacies');

// Collapse bends into the edge between junctions. Keep the entire geometry and sum
// the projected segment lengths. A dead end without a pharmacy cannot shorten a path.
const keep = id => graph.get(id).size !== 2 || sources.has(id);
const features = [];
for (const key of connected) {
    const junction = graph.get(key).size >= 3;
    if (!junction && !sources.has(key)) continue;
    const links = new Map();
    for (const first of graph.get(key).keys()) {
        let from = key, to = first, meters = 0, crossing = false;
        const via = [];
        for (;;) {
            meters += length(from, to);
            crossing ||= graph.get(from).get(to);
            if (keep(to)) break;
            via.push(coordinates.get(to));
            const next = [...graph.get(to).keys()].find(id => id !== from);
            from = to;
            to = next;
        }
        if (key === to || (!sources.has(to) && graph.get(to).size === 1)) continue;
        if (links.has(to) && links.get(to).meters <= meters) continue;
        links.set(to, { to, meters: Number(meters.toFixed(3)), via: via.length ? via : undefined, bridge: crossing || undefined });
    }
    features.push(point(coordinates.get(key), {
        key, junction, pharmacy: Number(sources.has(key)), name: sources.get(key), links: [...links.values()],
    }));
}
if (features.flatMap(f => f.properties.links).filter(link => link.bridge).length !== 2)
    throw new Error('Expected one bidirectional crossing for Marko-Feingold-Steg.');

// The extract includes both outer ways of river relation 1662982. Assemble the
// exterior before clipping because some distant island members are absent.
const shore = [...banks.get('w86307225'), ...banks.get('w747253558').slice(1)];
const surface = bboxPolygon(bounds, { properties: { layer: 'surface' } });
const river = bboxClip(polygon([shore], { layer: 'water' }), bounds);
const parks = JSON.parse(osmium('export', pbf, '--geometry-types', 'polygon', '-f', 'geojson')).features
    .filter(f => f.properties.leisure === 'park' && area(f) >= 500)
    .map(f => bboxClip(f, bounds)).filter(f => f.geometry.coordinates.length)
    .map(f => ({ ...f, properties: { layer: 'parks' } }));

for (const [name, rows] of [['junctions', features], ['context', [surface, ...parks, river]]]) {
    await writeFile('gallery/public/data/salzburg-' + name + '.geojson', JSON.stringify(featureCollection(rows)) + '\n');
}
