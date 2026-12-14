import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { drawer, floatingChrome, guideBar, kpiGrid } from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;

    const host = document.querySelector<HTMLElement>('#chrome-host')!;
    host.replaceChildren();

    // 1. Container-scoped floating chrome with a live AutkMap canvas in `shell.stage`
    const guide = guideBar({ defaultText: 'Double-click any neighborhood on the map to inspect it.' });
    const shell = floatingChrome({
        brand: { title: 'Manhattan Inspector' },
        guide: guide.element,
    });

    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    shell.stage.append(canvas);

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

    shell.element.append(inspector.element);
    host.append(shell.element);

    // 3. Initialize AutkMap inside the shell stage
    const map = new AutkMap(canvas, { showUi: { legend: true } });
    await map.init();
    map.loadCollection('neighborhoods', { collection, property: 'properties.shape_area' });
    map.updateColorMap('neighborhoods', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
    map.updateRenderInfo('neighborhoods', { isClick: true, isColorMap: true });
    map.fitBounds();
    map.draw();

    map.events.on(MapEvent.CLICK, ({ selection }) => {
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
    });

    clearBtn.addEventListener('click', () => {
        map.setSelection('neighborhoods', []);
        inspector.setOpen(false);
        guide.reset();
    });

    onExampleDispose(() => {
        guide.dispose();
        inspector.dispose();
        shell.dispose();
        map.destroy();
    });
}

void runExample(main);
