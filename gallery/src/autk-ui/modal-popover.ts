import '@urban-toolkit/autk-ui/styles.css';
import type { FeatureCollection } from 'geojson';
import { ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMap, MapEvent } from '@urban-toolkit/autk-map';
import { bindUrl, choice, choices, integer, numbers, omitDefault } from '@urban-toolkit/autk-ui';
import {
    bar,
    floatingLayout,
    kpiGrid,
    modal,
    panel,
    popover,
    rangeSlider,
    segmented,
} from '@urban-toolkit/autk-ui/dom';
import { onExampleDispose, runExample } from '../example';

const BASE_URL = (import.meta as unknown as { env: { BASE_URL: string } }).env.BASE_URL;

async function main(): Promise<void> {
    const collection = (await fetch(`${BASE_URL}data/mnt_neighs_proj.geojson`).then((r) => r.json())) as FeatureCollection;
    const totalArea = collection.features.reduce((sum, f) => sum + Number(f.properties?.shape_area ?? 0), 0);

    const host = document.querySelector<HTMLElement>('#overlay-host')!;
    host.replaceChildren();

    const state = choices({
        style: omitDefault(choice(['light', 'dark'], 'light')),
        opacity: omitDefault(integer({ min: 20, max: 100, fallback: 85 })),
        cam: numbers(6, { digits: 1 }),
    });
    const unbindUrl = bindUrl(state, { part: 'hash' });

    // 1. Floating layout with brand bar (top-left) and action bar (top-right)
    const layout = floatingLayout();
    const brandBar = bar({ brand: { title: 'Manhattan Viewer' } });
    layout.slots.topLeft.append(brandBar.element);

    const displayBtn = document.createElement('button');
    displayBtn.type = 'button';
    displayBtn.className = 'autk-btn';
    displayBtn.textContent = 'Display ▾';

    const summaryBtn = document.createElement('button');
    summaryBtn.type = 'button';
    summaryBtn.className = 'autk-btn autk-btn-primary';
    summaryBtn.textContent = 'Scene summary';

    const actionBar = bar({ ariaLabel: 'Map actions', items: [displayBtn] });
    actionBar.addSeparator();
    actionBar.append(summaryBtn);
    layout.slots.topRight.append(actionBar.element);

    // 2. Floating corner panel (bottom-left) showing live display settings
    const statusPanel = panel({
        title: 'Active settings',
        subtitle: 'Floating panel',
        floating: true,
    });
    const statusText = document.createElement('p');
    statusText.style.margin = '0';
    statusText.style.fontSize = 'var(--autk-text-xs)';
    statusText.style.color = 'var(--autk-ink-secondary)';
    statusPanel.body.append(statusText);
    layout.slots.bottomLeft.append(statusPanel.element);

    // 3. Anchored popover for Display options (map style + layer opacity)
    const displayPopover = popover({
        anchor: displayBtn,
        title: 'Display options',
        placement: 'bottom-end',
        widthPx: 270,
    });
    const styleControl = segmented(state, 'style', {
        label: 'Map style',
        text: (v) => (v === 'light' ? 'Light' : 'Dark'),
    });
    const opacityControl = rangeSlider(state, 'opacity', {
        label: 'Layer opacity',
        min: 20,
        max: 100,
        step: 5,
        format: (v) => `${v}%`,
    });
    displayPopover.body.append(styleControl.element, opacityControl.element);

    // 4. Modal dialog for Scene summary (KPIs + footer actions)
    const summaryModal = modal({
        title: 'Scene summary',
        subtitle: 'Manhattan neighborhoods',
        widthPx: 420,
    });
    const summaryIntro = document.createElement('p');
    summaryIntro.style.margin = '0';
    summaryIntro.textContent = 'This modal dialog is scoped to the layout container, closes on backdrop click or Escape, and restores focus to its trigger button.';
    const kpis = kpiGrid();
    summaryModal.body.append(summaryIntro, kpis.element);

    const closeFooterBtn = document.createElement('button');
    closeFooterBtn.type = 'button';
    closeFooterBtn.className = 'autk-btn autk-btn-primary';
    closeFooterBtn.textContent = 'Done';
    closeFooterBtn.addEventListener('click', () => summaryModal.setOpen(false));
    summaryModal.footer.append(closeFooterBtn);

    const canvas = document.createElement('canvas');
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    layout.stage.append(canvas);

    layout.element.append(displayPopover.element, summaryModal.element);
    host.append(layout.element);

    // 5. Initialize live AutkMap and bind controls + camera to URL hash
    const map = new AutkMap(canvas, { showUi: { legend: true } });
    map.style.setPredefinedStyle(state.value.style);
    await map.init();
    map.loadCollection('neighborhoods', { collection, property: 'properties.shape_area' });
    map.updateColorMap('neighborhoods', { colorMap: { interpolator: ColorMapInterpolator.SEQ_BLUES } });
    map.updateRenderInfo('neighborhoods', { isColorMap: true, opacity: state.value.opacity / 100 });
    if (state.value.cam) {
        const c = state.value.cam;
        map.camera.resetCamera([0, 1, 0], [c[0], c[1], c[2]], [c[3], c[4], c[5]]);
    } else {
        map.fitBounds();
    }
    map.draw();

    const syncUi = () => {
        const { style, opacity } = state.value;
        statusText.textContent = `Style: ${style} · Opacity: ${opacity}%`;
        kpis.render([
            { label: 'Neighborhoods', value: String(collection.features.length) },
            { label: 'Total area', value: `${(totalArea / 1e6).toFixed(1)}M` },
            { label: 'Style', value: style === 'light' ? 'Light' : 'Dark' },
            { label: 'Opacity', value: `${opacity}%` },
        ]);
    };
    syncUi();

    map.events.on(MapEvent.CAMERA, (e) => {
        if (e.phase !== 'end' || e.source !== 'pointer') return;
        state.set('cam', [...e.lookAt, ...e.eye], { history: 'replace', source: 'map' });
    });

    const offState = state.onChange((next, prev, opts) => {
        if (next.style !== prev.style) map.style.setPredefinedStyle(next.style);
        if (next.opacity !== prev.opacity) {
            map.updateRenderInfo('neighborhoods', { opacity: next.opacity / 100 });
        }
        if (opts.source !== 'map' && next.cam !== prev.cam) {
            if (next.cam) map.camera.resetCamera([0, 1, 0], [next.cam[0], next.cam[1], next.cam[2]], [next.cam[3], next.cam[4], next.cam[5]]);
            else map.fitBounds();
        }
        map.draw();
        syncUi();
    });

    displayBtn.addEventListener('click', () => displayPopover.toggle());
    summaryBtn.addEventListener('click', () => {
        displayPopover.setOpen(false);
        summaryModal.setOpen(true);
    });

    onExampleDispose(() => {
        offState();
        unbindUrl();
        styleControl.dispose();
        opacityControl.dispose();
        displayPopover.dispose();
        summaryModal.dispose();
        statusPanel.dispose();
        brandBar.dispose();
        actionBar.dispose();
        layout.dispose();
        map.destroy();
    });
}

void runExample(main);
