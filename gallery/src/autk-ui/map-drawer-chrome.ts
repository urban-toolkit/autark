import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { bindUrl, choices, custom } from '@urban-toolkit/autk-ui';
import { bar, drawer, floatingLayout, guideBar, kpiGrid } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';
import { applyCameraPose, cameraParam, readCameraPose, type CameraPose } from './camera-param';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

const indexList = custom<readonly number[]>(
    (raw) => (raw ? Object.freeze(raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 0)) : []),
    (ids) => (ids.length ? ids.join(',') : null),
);

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#chrome-host')!;
    host.replaceChildren();

    // 1. Container-scoped floating layout with a live AutkMap canvas in `layout.stage`
    const layout = floatingLayout();
    const brandBar = bar({ brand: { title: 'Manhattan Inspector' } });
    const guide = guideBar({ defaultText: 'Double-click any neighborhood on the map to inspect it.' });
    layout.slots.topLeft.append(brandBar.element);
    layout.slots.topCenter.append(guide.element);

    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    layout.stage.append(canvas);

    // 2. Slide-in inspector drawer with explicit bottom clearance above the map legend
    const inspector = drawer({
        title: 'Selected neighborhoods',
        side: 'right',
        open: false,
        widthPx: 300,
        bottomClearancePx: 120,
    });
    const kpis = kpiGrid();
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'autk-btn';
    clearBtn.textContent = 'Clear selection';
    inspector.body.append(kpis.element, clearBtn);

    layout.element.append(inspector.element);
    host.append(layout.element);

    // 3. Initialize AutkMap inside the layout stage and bind camera + selection to URL hash
    const view = choices({
        cam: cameraParam(),
        sel: indexList,
    });
    const unbindUrl = bindUrl(view, { part: 'hash' });

    const map = new AutkMap(canvas, { showUi: { legend: true } });
    await map.init();
    map.loadCollection('neighborhoods', { collection, property: 'properties.shape_area' });
    map.updateColorMap('neighborhoods', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
    map.updateRenderInfo('neighborhoods', { isClick: true, isColorMap: true });

    const applySelection = (selection: readonly number[]) => {
        map.setSelection('neighborhoods', map.getFeatureIndex('neighborhoods').idsAt(selection));
        if (!selection.length) {
            inspector.setOpen(false);
            guide.reset();
            return;
        }
        const features = selection.map((i) => collection.features[i]).filter(Boolean);
        const totalArea = features.reduce((sum, f) => sum + Number(f.properties?.shape_area ?? 0), 0);
        const totalLeng = features.reduce((sum, f) => sum + Number(f.properties?.shape_leng ?? 0), 0);
        kpis.render([
            { label: 'Selected', value: String(features.length) },
            { label: 'Total area', value: `${(totalArea / 1e6).toFixed(2)}M` },
            { label: 'Perimeter', value: `${(totalLeng / 1e3).toFixed(1)}k` },
        ]);
        guide.setHint(`Inspecting ${features.length} selected neighborhood${features.length === 1 ? '' : 's'}.`);
        inspector.setOpen(true);
    };

    const applyCamera = (cam: CameraPose | null) => {
        if (cam) applyCameraPose(map, cam);
        else map.fitBounds();
    };

    applyCamera(view.value.cam);
    applySelection(view.value.sel);
    map.draw();

    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        view.set('cam', readCameraPose(map), { history: 'replace', source: 'map' });
    });

    map.events.on(MapEvent.CLICK, ({ selection }) => {
        view.set('sel', map.getFeatureIndex('neighborhoods').positionsOf(selection), { history: 'push', source: 'map' });
    });

    const offView = view.onChange((next, prev, opts) => {
        if (opts.source !== 'map' && next.cam !== prev.cam) applyCamera(next.cam);
        if (next.sel !== prev.sel) applySelection(next.sel);
        map.draw();
    });

    clearBtn.addEventListener('click', () => {
        view.set('sel', [], { history: 'push' });
    });

    onExampleDispose(() => {
        offView();
        unbindUrl();
        brandBar.dispose();
        guide.dispose();
        inspector.dispose();
        layout.dispose();
        map.destroy();
    });
}

void runExample(main);
