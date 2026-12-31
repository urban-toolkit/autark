import { AutkComputeEngine } from '@urban-toolkit/autk-compute';
import { ensureAutkIds, indexFeatures, type AutkId } from '@urban-toolkit/autk-core';
import type { FeatureCollection, LineString, Point, Position } from 'geojson';

type Link = { to: string; meters: number; via?: Position[]; bridge?: boolean };
type Node = { key: string; junction: boolean; pharmacy: number; name?: string; links: Link[] };
export type Network = FeatureCollection<Point, Node>;

export async function pharmacyRoutes(network: Network, signal?: AbortSignal) {
    const collection = ensureAutkIds(network);
    const nodes = indexFeatures(collection);
    const ids = new Map(collection.features.map(f => [f.properties.key, f.autkId]));
    const pharmacies = collection.features.filter(f => f.properties.pharmacy);
    const junctions = collection.features.filter(f => f.properties.junction);
    const edges = new Map<AutkId, Map<AutkId, Link>>();
    const streets: FeatureCollection<LineString> = { type: 'FeatureCollection', features: [] };
    let bridge: Position[] = [];
    function geometry(from: AutkId, to: AutkId, link: Link) {
        return [nodes.get(from)!.geometry.coordinates, ...(link.via ?? []), nodes.get(to)!.geometry.coordinates];
    }
    for (const { autkId, properties } of collection.features) {
        const links = new Map<AutkId, Link>();
        for (const link of properties.links) {
            const to = ids.get(link.to)!;
            links.set(to, link);
            if (autkId > to) continue;
            const coordinates = geometry(autkId, to, link);
            if (link.bridge) bridge = coordinates;
            else streets.features.push({
                type: 'Feature', geometry: { type: 'LineString', coordinates },
                properties: { sourceAutkIds: [autkId, to] },
            });
        }
        edges.set(autkId, links);
    }

    const engine = new AutkComputeEngine();
    async function solve(closed: boolean) {
        const neighbors = new Map([...edges].map(([id, links]) => [
            id, [...links].filter(([, link]) => !(closed && link.bridge))
                .map(([to, link]) => ({ id: to, weight: link.meters })),
        ]));
        const result = await engine.run({
            algorithm: 'multi-source-shortest-path',
            collection, attributes: ['pharmacy'], weights: { neighbors }, signal,
        });
        const byId = indexFeatures(result.collection);
        const distance = (id: AutkId) => Number(byId.get(id)!.properties!.compute.distance);
        const predecessor = result.references!.predecessor;
        function previous(id: AutkId) {
            const parent = predecessor.get(id);
            if (parent == null || distance(parent) >= distance(id)) throw new Error('No path to a pharmacy.');
            return parent;
        }
        // Follow the returned IDs all the way to a source, preserving the bends of each street.
        function route(id: AutkId) {
            const coordinates = [nodes.get(id)!.geometry.coordinates];
            while (!nodes.get(id)!.properties.pharmacy) {
                const next = previous(id);
                coordinates.push(...geometry(id, next, edges.get(id)!.get(next)!).slice(1));
                id = next;
            }
            return coordinates;
        }
        const destinations = new Map(pharmacies.map(f => [f.autkId, f]));
        function destination(id: AutkId) {
            while (!destinations.has(id)) id = previous(id);
            return destinations.get(id)!;
        }
        const nearest = new Map(junctions.map(f => [f.autkId, destination(f.autkId)]));
        const points = {
            type: 'FeatureCollection' as const,
            features: result.collection.features.filter(f => f.properties!.junction),
        };
        return { distance, route, nearest, points };
    }

    const open = await solve(false);
    const closed = await solve(true);
    const increase = (id: AutkId) => closed.distance(id) - open.distance(id);
    const switches = junctions.map(f => f.autkId)
        .filter(id => open.nearest.get(id)!.autkId !== closed.nearest.get(id)!.autkId)
        .sort((a, b) => increase(b) - increase(a));
    const longer = junctions.filter(f => increase(f.autkId) > 0.01).length;
    return { open, closed, switches, longer, increase, pharmacies, streets, bridge };
}
