import { ColorMap, ColorMapDomainStrategy, ColorMapInterpolator } from '@urban-toolkit/autk-core';
import { AutkMapUi } from '../src/map-ui';
import type { AutkMap } from '../src/map';
import type { Layer } from '../src/layer';

/** Real browser layout: long categorical names must wrap rather than collide. No GPU is needed. */
export async function runWebGpuCases() {
    const labels = ['Bakerloo', 'Central', 'Circle', 'District', 'Hammersmith & City', 'Jubilee',
        'Metropolitan', 'Northern', 'Piccadilly', 'Victoria', 'Waterloo & City'];
    const layer = {
        layerInfo: { id: 'tube_lines' },
        layerRenderInfo: {
            isColorMap: true,
            colormap: {
                config: { interpolator: ColorMapInterpolator.CAT_PAIRED, domainSpec: { type: ColorMapDomainStrategy.USER, params: labels } },
                computedLabels: labels,
            },
        },
    } as unknown as Layer;
    const host = document.createElement('div');
    host.style.position = 'relative';
    const canvas = document.createElement('canvas');
    Object.assign(canvas.style, { display: 'block', width: '960px', height: '400px' });
    host.appendChild(canvas);
    document.body.appendChild(host);
    const ui = new AutkMapUi({ canvas, selectionTool: 'none', layerManager: { searchByLayerId: () => layer } } as unknown as AutkMap);
    const assert = (value: boolean, message: string) => { if (!value) throw new Error(message); };
    const settle = async () => {
        for (let i = 0; i < 3; i++) await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    };
    const checks: string[] = [];
    const resizeErrors: string[] = [];
    const recordResizeError = (event: ErrorEvent) => {
        if (event.message.includes('ResizeObserver loop')) resizeErrors.push(event.message);
    };
    window.addEventListener('error', recordResizeError);
    try {
        ui.buildBranding();
        ui.buildUi({ menu: false, legend: true, selection: false, selectionFlow: false });
        const legend = host.querySelector<HTMLElement>('[id^="autkMapLegend-"]')!;
        ui.refreshLegend(layer);
        await settle();
        legend.style.display = 'none';
        canvas.style.height = '320px';
        await settle();
        legend.style.display = 'flex';
        await settle();
        assert(!resizeErrors.length, 'Showing the resized legend must not cause a resize loop');
        checks.push('categorical legend can be hidden, resized and reopened');
        for (const [width, height] of [[960, 400], [320, 220], [200, 220]]) {
            canvas.style.width = `${width}px`;
            canvas.style.height = `${height}px`;
            ui.handleResize();
            await settle();
            const list = legend.querySelector<HTMLElement>('.autk-map-legend-categories');
            assert(!!list, 'Categorical legend needs a swatch list, not a cramped horizontal ramp');
            const rows = [...list!.children] as HTMLElement[];
            assert(rows.length === labels.length, 'Every category needs its own row');
            const colors = ColorMap.getColorArray(ColorMapInterpolator.CAT_PAIRED, 12);
            rows.forEach((row, index) => {
                const [swatch, text] = [...row.children] as HTMLElement[];
                const c = colors[index];
                assert(text.textContent === labels[index], 'Label order changed');
                assert(swatch.style.backgroundColor === `rgb(${c.r}, ${c.g}, ${c.b})`, 'Swatch color does not match the palette');
                assert(swatch.getBoundingClientRect().right <= text.getBoundingClientRect().left, 'Swatch overlaps its label');
                if (index > 0) assert(rows[index - 1].getBoundingClientRect().bottom <= row.getBoundingClientRect().top, 'Category rows overlap');
            });
            const bounds = legend.getBoundingClientRect(), map = canvas.getBoundingClientRect();
            assert(bounds.left >= map.left && bounds.right <= map.right && bounds.top >= map.top && bounds.bottom <= map.bottom, 'Legend must stay inside the canvas');
            assert(legend.scrollWidth <= legend.clientWidth, 'Long names must wrap instead of overflowing');
            if (height === 220) {
                assert(list!.scrollHeight > list!.clientHeight, 'Tall categorical legends must scroll');
                list!.scrollTop = list!.scrollHeight;
                assert(list!.scrollTop > 0, 'Last category must remain reachable');
                list!.scrollTop = 0;
            }
            checks.push(`${width}x${height}: 11 readable names, matching swatches, bounded and scrollable`);
        }
        layer.layerInfo.id = 'Cluster';
        layer.layerRenderInfo.colormap.config = {
            interpolator: ColorMapInterpolator.CAT_PAIRED,
            domainSpec: { type: ColorMapDomainStrategy.USER, params: ['1', '2', '3', '4', '5', '6', '7', '8'] },
        };
        layer.layerRenderInfo.colormap.computedLabels = ['1', '2', '3', '4', '5', '6', '7', '8'];
        canvas.style.width = '960px';
        canvas.style.height = '400px';
        ui.refreshLegend(layer);
        await settle();
        assert(!legend.querySelector('.autk-map-legend-categories') && !!legend.querySelector('svg'), 'Short categorical labels should use the compact horizontal bar');
        assert(legend.scrollHeight <= legend.clientHeight && legend.scrollWidth <= legend.clientWidth, 'Compact categorical legend must not show scrollbars');
        checks.push('short categorical labels render as a compact horizontal bar');

        layer.layerInfo.id = 'Summer surface temperature, 2024 (°C)';
        layer.layerRenderInfo.colormap.config = {
            interpolator: ColorMapInterpolator.SEQ_VIRIDIS,
            domainSpec: { type: ColorMapDomainStrategy.MIN_MAX },
        };
        layer.layerRenderInfo.colormap.computedLabels = ['26.76', '34.58'];
        ui.refreshLegend(layer);
        await settle();
        assert(!legend.querySelector('.autk-map-legend-categories') && !!legend.querySelector('svg'), 'Continuous legends must keep their color ramp');
        assert(legend.scrollHeight <= legend.clientHeight && legend.scrollWidth <= legend.clientWidth, 'Multi-line continuous legend must grow cleanly without scrollbars');
        assert(legend.getBoundingClientRect().height < 130, 'Continuous legend must remain compact after a categorical legend');
        checks.push('multi-line continuous legend grows without scrollbars');

        const slot = document.createElement('details');
        slot.style.width = '190px';
        const heading = document.createElement('summary');
        heading.textContent = 'Map legend';
        slot.append(heading);
        host.after(slot);
        const inline = new AutkMapUi(ui.map, slot);
        try {
            const config = { menu: false, legend: true, selection: false, selectionFlow: false };
            inline.buildUi(config);
            inline.refreshLegend(layer);
            slot.open = true;
            const key = slot.querySelector<HTMLElement>('[id^="autkMapLegend-"]')!;
            assert(key.offsetWidth === slot.clientWidth && key.querySelector('svg') !== null, 'Inline legend must fit its host');
            canvas.style.width = '100px';
            inline.handleResize();
            assert(key.offsetWidth === slot.clientWidth, 'Canvas resizing must not clip a docked legend');
            inline.applyConfig({ ...config, legend: false });
            assert(key.offsetHeight === 0, 'Disabling an inline legend should release its space');
            inline.applyConfig(config);
            assert(key.offsetHeight > 0 && slot.lastElementChild === key, 'Restore the same legend');
        } finally {
            inline.destroy();
            slot.remove();
        }
        assert(slot.childElementCount === 1 && slot.firstChild === heading, 'Destroy must preserve caller content');
        checks.push('inline legend reserves no map space and follows its host');
        return { status: 'passed', checks };
    } finally {
        window.removeEventListener('error', recordResizeError);
        ui.destroy();
        host.remove();
    }
}
