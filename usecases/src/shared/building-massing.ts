import type { Feature, GeometryCollection, Polygon, Position } from 'geojson';
import { intersection, union } from 'polyclip-ts';
import { computeBoundingBox, resolveBuildingParts } from '@urban-toolkit/autk-core';

export type MassingBlock = {
    /** Block height in meters (1–500). */
    height: number;
    /** Width as a percentage of the base footprint bounds (10–100). */
    width: number;
    /** Depth as a percentage of the base footprint bounds (10–100). */
    depth: number;
};

export function defaultMassingBlocks(height = 40): MassingBlock[] {
    return [{ height, width: 100, depth: 100 }];
}

export function totalMassingHeight(blocks: readonly MassingBlock[]): number {
    return blocks.reduce((sum, block) => sum + block.height, 0);
}

/** Wraps a closed workspace-CRS ring into a Polygon feature suitable for `buildMassingFeature`. */
export function ringToFootprintFeature(ring: readonly [number, number][], id?: string | number): Feature<Polygon> {
    if (ring.length < 3) throw new Error('A footprint polygon requires at least 3 vertices.');
    const coords: [number, number][] = ring.map(([x, y]) => [x, y]);
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
        coords.push([first[0], first[1]]);
    }
    return {
        type: 'Feature',
        id,
        geometry: { type: 'Polygon', coordinates: [coords] },
        properties: { building_id: id },
    };
}

function extractGroundGeometries(source: Feature): GeometryCollection['geometries'] {
    const ground: GeometryCollection['geometries'] = [];
    for (const { geometry, baseMeters: base } of resolveBuildingParts(source)) {
        const bounds = computeBoundingBox(geometry);
        const area = bounds ? (bounds.maxLon - bounds.minLon) * (bounds.maxLat - bounds.minLat) : 0;
        if (base === 0 && area > 0) ground.push(geometry);
    }
    return ground;
}

function groundPolygons(ground: GeometryCollection['geometries']) {
    const xy = (ring: Position[]) => ring.map(([x, y]): [number, number] => [x, y]);
    return ground.flatMap(geom => {
        if (geom.type === 'Polygon') return [geom.coordinates.map(xy)];
        if (geom.type === 'MultiPolygon') return geom.coordinates.map(poly => poly.map(xy));
        const rings = geom.type === 'LineString' ? [geom.coordinates] : geom.type === 'MultiLineString' ? geom.coordinates : [];
        return rings.filter(ring => ring.length >= 3).map(ring => [xy(ring)]);
    });
}

/** Workspace coordinates, with holes retained for footprint intersection tests. */
export function buildingFootprint(source: Feature) {
    const polygons = groundPolygons(extractGroundGeometries(source));
    return polygons.length > 1 ? union(polygons) : polygons;
}

/**
 * Builds a vertical stack of massing blocks from a base footprint (either an existing
 * building feature or a newly drawn polygon feature).
 *
 * Every block—including Block 1 (base)—supports `width` and `depth` percentages (10–100%)
 * clipped to the footprint bounds and stacked by `height` (in meters). Each upper block
 * must fit within the width and depth of the block below it.
 */
export function buildMassingFeature(
    baseFootprint: Feature,
    blocks: readonly MassingBlock[],
    options: { id?: string | number } = {},
): Feature<GeometryCollection> {
    const ground = extractGroundGeometries(baseFootprint);
    if (!ground.length) throw new Error('This footprint does not have usable ground geometry.');
    if (!blocks.length || blocks.length > 6) throw new Error('A building design needs one to six blocks.');

    const geometries: GeometryCollection['geometries'] = [];
    const parts: { geometryIndex: number; min_height: number; height: number }[] = [];
    const bounds = computeBoundingBox({ type: 'GeometryCollection', geometries: ground })!;
    const cx = (bounds.minLon + bounds.maxLon) / 2;
    const cy = (bounds.minLat + bounds.maxLat) / 2;
    const polygons = groundPolygons(ground);
    let plate: ReturnType<typeof union> | undefined;
    let top = 0;

    for (const [i, block] of blocks.entries()) {
        const { height, width, depth } = block;
        if (!Number.isFinite(height) || height < 1 || height > 500) {
            throw new Error(`Block ${i + 1}: enter a height between 1 and 500 m.`);
        }
        if (![width, depth].every(value => Number.isFinite(value) && value >= 10 && value <= 100)) {
            throw new Error(`Block ${i + 1}: width and depth must be between 10% and 100%.`);
        }
        const previous = blocks[i - 1];
        if (previous && (width > previous.width || depth > previous.depth)) {
            throw new Error(`Block ${i + 1} cannot be wider or deeper than the block below it.`);
        }
        const base = top;
        top += height;
        if (i === 0 && width === 100 && depth === 100) {
            for (const geometry of ground) {
                parts.push({ geometryIndex: geometries.length, min_height: base, height: top });
                geometries.push(geometry);
            }
            continue;
        }
        plate ??= polygons.length ? union(polygons) : [];
        const dx = (bounds.maxLon - bounds.minLon) * width / 200;
        const dy = (bounds.maxLat - bounds.minLat) * depth / 200;
        plate = intersection(plate, [[[cx - dx, cy - dy], [cx + dx, cy - dy], [cx + dx, cy + dy], [cx - dx, cy + dy], [cx - dx, cy - dy]]]);
        if (!plate.length) {
            throw new Error(`Block ${i + 1} has no supported footprint. Increase its width or depth.`);
        }
        parts.push({ geometryIndex: geometries.length, min_height: base, height: top });
        geometries.push({ type: 'MultiPolygon', coordinates: plate });
    }

    const id = options.id ?? baseFootprint.properties?.building_id ?? baseFootprint.id;
    return {
        type: 'Feature',
        id,
        geometry: { type: 'GeometryCollection', geometries },
        properties: {
            building_id: id,
            height: top,
            parts,
        },
    };
}

export interface MassingEditorController {
    readBlocks(): MassingBlock[];
    setBlocks(blocks: readonly MassingBlock[]): void;
}

/**
 * Renders the shared multi-block massing editor (`Height (m)`, `Width (%)`, `Depth (%)`)
 * for Urbane and Shadow Profiler. When the base can be removed, the next block
 * becomes the new base. Every design retains at least one block.
 */
export function createMassingEditor(
    host: HTMLElement,
    addBtn: HTMLButtonElement,
    initialBlocks: readonly MassingBlock[] = defaultMassingBlocks(),
    onChange?: (blocks: MassingBlock[]) => void,
    options: { removableBase?: boolean } = {},
): MassingEditorController {
    const readBlocks = (): MassingBlock[] => [...host.querySelectorAll('fieldset')].map(row => ({
        height: row.querySelector<HTMLInputElement>('[name="height"]')!.valueAsNumber,
        width: row.querySelector<HTMLInputElement>('[name="width"]')!.valueAsNumber,
        depth: row.querySelector<HTMLInputElement>('[name="depth"]')!.valueAsNumber,
    }));

    const render = (blocks: readonly MassingBlock[]): void => {
        host.replaceChildren();
        addBtn.disabled = blocks.length >= 6;
        blocks.forEach((block, i) => {
            const row = document.createElement('fieldset');
            row.className = 'autk-fieldset';
            const caption = document.createElement('legend');
            caption.textContent = i === 0 ? 'Block 1 · base' : `Block ${i + 1}`;
            row.append(caption);

            const fields = [
                ['height', 'Height (m)', 1, 500, 1],
                ['width', 'Width (%)', 10, 100, 1],
                ['depth', 'Depth (%)', 10, 100, 1],
            ] as const;

            for (const [field, label, min, max, step] of fields) {
                const input = document.createElement('input');
                Object.assign(input, {
                    type: 'number',
                    className: 'autk-input',
                    name: field,
                    min: String(min),
                    max: String(max),
                    step: String(step),
                    value: String(block[field]),
                    required: true,
                });
                const container = document.createElement('label');
                container.className = 'autk-field';
                container.textContent = label;
                if (field !== 'height') {
                    input.title = 'Percentage of the footprint bounds, clipped to the block below';
                }
                input.addEventListener('change', () => onChange?.(readBlocks()));
                container.append(input);
                row.append(container);
            }

            if (i > 0 || options.removableBase) {
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.className = 'autk-btn block-remove-btn';
                remove.dataset.size = 'compact';
                remove.textContent = 'Remove';
                remove.disabled = blocks.length === 1;
                remove.setAttribute('aria-label', `Remove block ${i + 1}`);
                remove.addEventListener('click', () => {
                    const next = readBlocks().filter((_, index) => index !== i);
                    render(next);
                    onChange?.(next);
                });
                row.append(remove);
            }
            host.append(row);
        });
    };

    addBtn.addEventListener('click', () => {
        const blocks = readBlocks();
        const last = blocks[blocks.length - 1];
        if (!last || blocks.length >= 6) return;
        const next: MassingBlock[] = [
            ...blocks,
            {
                height: Math.max(10, Math.round(last.height * 0.75)),
                width: Math.max(10, last.width - 15),
                depth: Math.max(10, last.depth - 15),
            },
        ];
        render(next);
        onChange?.(next);
    });

    render(initialBlocks);
    return { readBlocks, setBlocks: render };
}
