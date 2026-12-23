import { ensureAutkIds, type AutkId } from './feature-identity';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import { localLinePath } from './utils-geometry';
import { GeometryDiagnostics } from './utils-layer';

/** One half of a bevel, owned by the road on that side of the corner. */
interface RoadJoin {
    start: boolean;
    left: boolean;
    /** Unit vector into the uncovered sector, shared by both halves. */
    direction: [number, number];
}

export interface LinePath {
    points: number[][];
    joins?: RoadJoin[];
    /** Left/right distances down the path per half-width, for OSM and uniform widths. */
    startTrim?: number[];
    endTrim?: number[];
}

interface Endpoint {
    path: LinePath;
    start: boolean;
    angle: number;
    width: number;
}

// Match source positions before float32 rounding. Nearby roads must stay separate.
function nodeKey(source: Position) {
    return `${source[0]},${source[1]},${source[2] ?? 0}`;
}

function addEndpoint(nodes: Map<string, Endpoint[]>, path: LinePath, source: Position, start: boolean, width: number) {
    const points = path.points;
    const center = points[start ? 0 : points.length - 1];
    const neighbor = points[start ? 1 : points.length - 2];
    const angle = Math.atan2(neighbor[1] - center[1], neighbor[0] - center[0]);
    const key = nodeKey(source);
    const endpoint = { path, start, angle, width };
    const existing = nodes.get(key);
    if (existing) existing.push(endpoint);
    else nodes.set(key, [endpoint]);
}

// A narrow spur can sit inside the end of a wider road at a shallow fork.
// When its offset meets the wider edge behind the cap, it cannot supply the
// outside corner. Join the wider neighbors directly and keep the spur intact.
function buriedSpur(branches: Endpoint[], i: number) {
    const spur = branches[i];
    const prev = branches[(i + branches.length - 1) % branches.length];
    const next = branches[(i + 1) % branches.length];
    if (spur.width >= Math.min(prev.width, next.width)) return false;
    const before = (spur.angle - prev.angle + 2 * Math.PI) % (2 * Math.PI);
    const after = (next.angle - spur.angle + 2 * Math.PI) % (2 * Math.PI);
    if (before >= Math.PI || after >= Math.PI) return false;
    return (after < Math.PI / 2 && spur.width + prev.width * Math.cos(before) < 0)
        || (before < Math.PI / 2 && spur.width + next.width * Math.cos(after) < 0);
}

// Intersect the two offset edges. A uniform width override uses cot(gap / 2).
function trimEdge(a: Endpoint, b: Endpoint, left: boolean, gap: number) {
    const key = a.start ? 'startTrim' : 'endTrim';
    const trim = a.path[key] ??= [0, 0, 0, 0];
    const side = left ? 0 : 1;
    // If the other edge would have to extend backward, meet its flat cap instead.
    const cosine = Math.cos(gap);
    const sine = Math.sin(gap);
    trim[side] = a.width + b.width * cosine < 0
        ? -sine / cosine
        : Math.max(0, (b.width / a.width + cosine) / sine);
    trim[side + 2] = 1 / Math.tan(gap / 2);
}

function joinRoads(branches: Endpoint[]) {
    if (branches.length < 2) return;
    branches.sort((a, b) => a.angle - b.angle);
    if (branches.length > 2) branches = branches.filter((_, i) => !buriedSpur(branches, i));
    for (let i = 0; i < branches.length; i++) {
        const a = branches[i];
        const b = branches[(i + 1) % branches.length];
        const gap = b.angle - a.angle + (i + 1 === branches.length ? 2 * Math.PI : 0);
        // Partition the overlap into two sectors meeting at the junction center.
        // Nearly parallel branches would require an unbounded miter.
        if (gap >= 2 * Math.asin(0.25) && gap < Math.PI - 1e-7) {
            trimEdge(a, b, a.start, gap);
            trimEdge(b, a, !b.start, gap);
        }
        // Each flat end covers 90 degrees on either side of its outgoing ray.
        // Only one angular interval can exceed 180 degrees, even at a junction.
        if (gap <= Math.PI + 1e-7 || gap >= 2 * Math.PI - 1e-7) continue;
        const middle = a.angle + gap / 2;
        const direction: [number, number] = [Math.cos(middle), Math.sin(middle)];
        (a.path.joins ??= []).push({ start: a.start, left: a.start, direction });
        (b.path.joins ??= []).push({ start: b.start, left: !b.start, direction });
    }
}

interface LineGroup {
    feature: Feature;
    autkId: AutkId;
    paths: LinePath[];
    width: number;
}

/** Stream ordinary paths. Only roads need a layer-wide index of shared endpoints. */
export function* lineGroups(collection: FeatureCollection<Geometry | null>, origin: number[],
    diagnostics: GeometryDiagnostics, role: 'polylines' | 'roads',
    resolveWidth: (feature: Feature, autkId: AutkId) => number): Generator<LineGroup> {
    const nodes = role === 'roads' ? new Map<string, Endpoint[]>() : undefined;
    const groups: LineGroup[] = [];
    const sources = new Map<LinePath, Position[]>();
    const seen = new Set<string>();
    const shared = new Set<string>();
    for (const feature of ensureAutkIds(collection).features) {
        if (!diagnostics.accepts(feature, feature.autkId, role)) continue;
        const width = resolveWidth(feature, feature.autkId);
        const paths: LinePath[] = [];
        for (const leaf of diagnostics.leaves(feature.geometry, feature.autkId, role)) {
            const lines = leaf.type === 'LineString' ? [leaf.coordinates]
                : leaf.type === 'MultiLineString' ? leaf.coordinates : [];
            for (const line of lines) {
                const points = localLinePath(line, origin);
                if (points.length < 2) {
                    diagnostics.skip(feature.autkId, 'collapsed or invalid path');
                    continue;
                }
                const path = { points };
                paths.push(path);
                const last = points[points.length - 1];
                if (nodes && (points[0][0] !== last[0] || points[0][1] !== last[1])) {
                    sources.set(path, line);
                    for (const key of new Set(line.map(nodeKey))) {
                        if (seen.has(key)) shared.add(key);
                        seen.add(key);
                    }
                }
            }
        }
        const group = { feature, autkId: feature.autkId, paths, width };
        if (nodes) groups.push(group);
        else yield group;
    }
    if (nodes) {
        // OSM through streets often share an interior vertex with a side street.
        // Split only at explicit shared nodes and retain the original feature owner.
        for (const group of groups) {
            group.paths = group.paths.flatMap(path => {
                const line = sources.get(path);
                if (!line) return [path];
                const parts: LinePath[] = [];
                let first = 0;
                for (let i = 1; i < line.length; i++) {
                    if (i < line.length - 1 && !shared.has(nodeKey(line[i]))) continue;
                    const part = first === 0 && i === line.length - 1 ? path
                        : { points: localLinePath(line.slice(first, i + 1), origin) };
                    if (part.points.length >= 2) {
                        addEndpoint(nodes, part, line[first], true, group.width);
                        addEndpoint(nodes, part, line[i], false, group.width);
                        parts.push(part);
                    }
                    first = i;
                }
                return parts;
            });
        }
        for (const branches of nodes.values()) joinRoads(branches);
        nodes.clear();
        yield* groups;
    }
}
