import { choice, choices, custom, date, flag, integer, omitDefault, ringParam } from '@urban-toolkit/autk-ui';
import { cameraParam } from '../../../shared/camera-param';
import type { AttributionRule } from '../compute-attribution';
import { defaultMassingBlocks, totalMassingHeight, type MassingBlock } from '../../../shared/building-massing';
import type { RoiPolygon } from '../metrics';
import type { BuildingEdit } from '../scenario';

export type WorkspaceMode = 'explore' | 'area' | 'scenario';

const region = ringParam({ digits: 5, geographic: true });
// Preserve small buildings and narrow overlaps when a proposal is shared.
const siteRing = ringParam({ digits: 8, geographic: true });
const parseRing = region.parse;
function formatRing(ring: RoiPolygon): string {
    return region.format(ring.map(([x, y]) => [x, y]))!;
}

export const roiCodec = custom<RoiPolygon | null>(parseRing, (ring) => (ring ? formatRing(ring) : null));

export const editsCodec = custom<readonly BuildingEdit[]>(
    (raw) => {
        if (!raw) return [];
        const edits: BuildingEdit[] = [];
        let towerIdx = 1;
        for (const entry of raw.split(';')) {
            if (entry.startsWith('d:')) {
                const sourceId = entry.slice(2).trim();
                if (sourceId) edits.push({ kind: 'demolish', sourceId });
            } else if (entry.startsWith('r:')) {
                const parts = entry.slice(2).split(':');
                const sourceId = parts[0]?.trim();
                const heightMeters = Number(parts[1]);
                if (sourceId && Number.isFinite(heightMeters) && heightMeters > 0) {
                    edits.push({ kind: 'replace', sourceId, heightMeters: Math.round(heightMeters) });
                }
            } else if (entry.startsWith('a:') || entry.startsWith('b:')) {
                const parts = entry.slice(2).split(':');
                const replacement = entry.startsWith('b:');
                let site = '';
                if (replacement) {
                    try { site = decodeURIComponent(parts.shift() ?? ''); } catch { continue; }
                    if (!site.trim()) continue;
                }
                if (parts.length !== 2) continue;
                const blocks: MassingBlock[] = [];
                for (const bStr of parts[0].split('+')) {
                    const [h, w, d] = bStr.split(',').map(Number);
                    if (Number.isFinite(h) && h > 0 && Number.isFinite(w) && w > 0 && Number.isFinite(d) && d > 0) {
                        blocks.push({ height: h, width: w, depth: d });
                    }
                }
                const footprint = siteRing.parse(parts[1]);
                if (blocks.length && footprint) {
                    edits.push({
                        kind: replacement ? 'redevelop' : 'add',
                        sourceId: site || `proposed-tower-${towerIdx++}`,
                        footprint,
                        heightMeters: totalMassingHeight(blocks),
                        blocks,
                    });
                }
            }
        }
        return Object.freeze(edits);
    },
    (edits) => {
        if (!edits.length) return null;
        return edits
            .map((edit) => {
                if (edit.kind === 'demolish') return `d:${edit.sourceId}`;
                if (edit.kind === 'replace') return `r:${edit.sourceId}:${Math.round(edit.heightMeters)}`;
                const blocks = edit.blocks?.length ? edit.blocks : defaultMassingBlocks(edit.heightMeters);
                const blocksStr = blocks
                    .map((b) => `${Math.round(b.height)},${Math.round(b.width)},${Math.round(b.depth)}`)
                    .join('+');
                const key = edit.kind === 'redevelop' ? `b:${encodeURIComponent(edit.sourceId)}` : 'a';
                const footprint = siteRing.format(edit.footprint.map(([x, y]) => [x, y]));
                return `${key}:${blocksStr}:${footprint}`;
            })
            .join(';');
    },
);

export const TIME_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** Save durable building keys and geographic coordinates so links survive a reload. */
export function createView() {
    const view = choices({
        mode: omitDefault(choice<WorkspaceMode>(['explore', 'area', 'scenario'], 'explore')),
        monthly: flag(),
        date: omitDefault(date({ fallback: '2024-06-21' })),
        days: omitDefault(integer({ min: 1, max: 366, fallback: 1 })),
        time: omitDefault(
            custom<string>(
                (raw) => (raw && TIME_RE.test(raw) ? raw : '13:00'),
                (val) => val,
            ),
        ),
        hours: omitDefault(integer({ min: 1, max: 24, fallback: 4 })),
        metric: omitDefault(choice<'gross' | 'continuous'>(['gross', 'continuous'], 'gross')),
        rule: omitDefault(choice<AttributionRule>(['overlap', 'nearest'], 'overlap')),
        cam: cameraParam(),
        roi: roiCodec,
        edits: editsCodec,
        attr: flag(),
        impact: flag(),
    });
    return view;
}
export type ShadowsView = ReturnType<typeof createView>;
