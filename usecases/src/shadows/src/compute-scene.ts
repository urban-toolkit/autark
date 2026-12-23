import { ComputeRender, type PreparedScene } from '@urban-toolkit/autk-compute';
import { packDirectionalScene } from './compute-forward';
import { buildPreviewGrid } from './grid';
import type { ShadowTriangle, ShadowVector } from './geometry';
import { sampleBuildingSurfaces } from './geometry';

interface Inputs {
    origin: [number, number];
    triangles: readonly ShadowTriangle[];
    bounds: [number, number, number, number];
    gridSize: number;
    metricCrs?: string;
    workspaceCrs?: string;
    groundOnly: boolean;
}

function prepare(input: Inputs) {
    const { origin, triangles, bounds, gridSize, metricCrs, groundOnly } = input;
    const grid = buildPreviewGrid(origin, bounds, gridSize, metricCrs, input.workspaceCrs);
    const surfaces = groundOnly ? [] : sampleBuildingSurfaces(triangles);
    const receivers = [...grid.receivers, ...surfaces.map((s) => s.point)];
    const normals: ShadowVector[] = [
        ...grid.receivers.map((): ShadowVector => [0, 0, 1]),
        ...surfaces.map((s) => s.normal),
    ];
    let pending: Promise<PreparedScene> | undefined;
    return {
        grid,
        surfaces,
        receiverCount: receivers.length,
        // A query with only cached directions needs no GPU scene.
        render: () => (pending ??= new ComputeRender().prepare(packDirectionalScene(receivers, triangles, normals))),
        dispose: async () => {
            if (pending) await (await pending.catch(() => undefined))?.dispose();
        },
    };
}

export type Analysis = ReturnType<typeof prepare>;
interface Entry {
    scene: Analysis;
    triangles: Inputs['triangles'];
    key: string;
    active: number;
    retired: boolean;
}

/** The app replaces triangle arrays on edits. Keep only the latest configuration,
 * allowing an in-flight query to finish before releasing its scene. */
export class AnalysisScenes {
    private current?: Entry;

    clear() {
        const entry = this.current;
        this.current = undefined;
        if (!entry) return;
        entry.retired = true;
        if (!entry.active) void entry.scene.dispose();
    }

    async use<T>(input: Inputs, work: (scene: Analysis) => Promise<T>): Promise<T> {
        const { triangles, origin, bounds, gridSize, metricCrs, groundOnly } = input;
        const key = JSON.stringify([origin, bounds, gridSize, metricCrs, input.workspaceCrs, groundOnly]);
        if (this.current?.triangles !== triangles || this.current.key !== key) {
            this.clear();
            this.current = { triangles, key, scene: prepare(input), active: 0, retired: false };
        }
        const entry = this.current;
        entry.active++;
        try {
            return await work(entry.scene);
        } catch (error) {
            if (this.current === entry && !(error instanceof Error && error.name === 'AbortError')) this.clear();
            throw error;
        } finally {
            entry.active--;
            if (entry.retired && !entry.active) await entry.scene.dispose();
        }
    }
}
