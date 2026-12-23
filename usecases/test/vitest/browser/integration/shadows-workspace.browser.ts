import { page } from 'vitest/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { ShadowsApp } from '../../../../src/shadows/src/app';
import { MONTH_LABELS } from '../../../../src/shadows/src/metrics';
import { initUi } from '../../../../src/shadows/src/ui';

afterEach(async () => {
    localStorage.clear();
    await page.viewport(1280, 900);
});

const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise(resolve => requestAnimationFrame(resolve));
};

async function mountWorkspace() {
    const original = location.href;
    const html = await (await fetch('/usecases/src/shadows/main.html')).text();
    document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
    document.body.className = 'autk-ui-root';
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = '/usecases/src/shadows/main.css';
    await new Promise<void>(resolve => { css.onload = () => resolve(); document.head.append(css); });
    const id = (name: string) => document.getElementById(name)!;
    const box = (name: string) => id(name).getBoundingClientRect();
    const input = (name: string) => id(name) as HTMLInputElement;
    const click = (name: string) => id(name).click();
    const selected = (name: string) => id(name).getAttribute('aria-selected');
    const resize = async (w: number, h: number) => {
        await page.viewport(w, h);
        await settle();
    };
    function cleanup() {
        css.remove();
        history.replaceState(null, '', original);
        document.body.replaceChildren();
        document.body.removeAttribute('style');
        document.body.removeAttribute('class');
    }
    return { id, input, box, click, selected, resize, cleanup };
}

it('shares desktop width across modes and tabs while restoring each view’s height independently', async () => {
    const { id, box, click, resize, cleanup } = await mountWorkspace();
    history.replaceState(null, '', '#mode=area&monthly=1');
    const app = new ShadowsApp();
    let callbacks: Parameters<ShadowsApp['setCallbacks']>[0] = {};
    Object.assign(app, {
        setCallbacks: (next: typeof callbacks) => { callbacks = next; },
        setRoiTool: vi.fn(), setAreaMaskActive: vi.fn(), getPreviewDisplayRange: () => undefined,
    });
    await resize(1280, 840);
    const ui = initUi(app);
    try {
        callbacks.onMonthlyChange!(MONTH_LABELS.map((month, i) => ({
            month, monthIndex: i + 1, weightedAreaM2: 10000, weight: 1, score: 10000,
        })), 120000);
        await settle();
        const drawer = id('inspectorDrawer');
        const adjust = (edge: string, key: string) =>
            drawer.querySelector<HTMLElement>(`[data-edge="${edge}"]`)!.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true }),
            );
        const natural = box('inspectorDrawer');
        expect(natural.width).toBe(481);
        adjust('bottom', 'ArrowDown');
        adjust('left', 'ArrowLeft');
        await settle();
        const requested = box('inspectorDrawer');
        expect(requested.height).toBeGreaterThan(natural.height);
        expect(requested.width).toBeGreaterThan(natural.width);
        click('analysisTab');
        await settle();
        expect(box('inspectorDrawer').height).toBeLessThan(natural.height);
        expect(box('inspectorDrawer').width).toBe(requested.width);
        click('modeExplore');
        await settle();
        expect(box('inspectorDrawer').width).toBe(requested.width);
        click('modeArea');
        click('toggleMonthly');
        await settle();
        expect(box('inspectorDrawer').height).toBe(requested.height);
        expect(box('inspectorDrawer').width).toBe(requested.width);
        click('toggleWeights');
        await settle();
        expect(box('inspectorDrawer').height).toBeGreaterThan(requested.height);
        click('toggleWeights');
        await settle();
        expect(box('inspectorDrawer').height).toBe(requested.height);
        adjust('bottom', 'Enter');
        adjust('left', 'Enter');
        await settle();
        expect(box('inspectorDrawer').height).toBe(natural.height);
        expect(box('inspectorDrawer').width).toBe(natural.width);
        click('analysisTab');
        await settle();
        expect(box('inspectorDrawer').width).toBe(natural.width);
        await resize(390, 844);
        const grip = document.querySelector<HTMLElement>('[role="separator"][aria-label="Resize Inspector"]')!;
        const initial = box('inspectorContent').height;
        expect(id('analysisPanel').scrollHeight).toBeLessThanOrEqual(id('analysisPanel').clientHeight + 1);
        grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        await settle();
        const manual = box('inspectorContent').height;
        expect(manual).toBeGreaterThan(initial);
        click('modeExplore');
        await settle();
        expect(box('inspectorContent').height).toBeGreaterThan(manual);
        click('modeArea');
        await settle();
        expect(box('inspectorContent').height).toBe(manual);
        grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await settle();
        expect(box('inspectorContent').height).toBe(initial);
    } finally {
        ui.dispose();
        cleanup();
    }
});

it('fits new Local results and restores separate user heights after remounting', async () => {
    let controlsHeight = 0;
    let resultsHeight = 0;
    for (const reload of [false, true]) {
        const { id, box, resize, click, cleanup } = await mountWorkspace();
        history.replaceState(null, '', '#mode=area');
        await resize(1280, 900);
        const app = new ShadowsApp();
        let callbacks: Parameters<ShadowsApp['setCallbacks']>[0] = {};
        Object.assign(app, {
            setCallbacks: (next: typeof callbacks) => { callbacks = next; },
            setRoiTool: vi.fn(), setAreaMaskActive: vi.fn(), showBuildingAttribution: vi.fn(),
            computeRoiAttribution: async () => ({ rule: 'overlap', contributions: [] }),
        });
        const ui = initUi(app);
        const height = () => box('inspectorDrawer').height;
        const adjust = (key: string) => id('inspectorDrawer').querySelector('[data-edge="bottom"]')!
            .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        try {
            callbacks.onMetricsChange!(null, true);
            await settle();
            if (!reload) {
                const initial = height();
                adjust('ArrowDown');
                controlsHeight = height();
                expect(controlsHeight).toBeGreaterThan(initial);
            }
            expect(height()).toBe(controlsHeight);
            click('runAttribution');
            await settle();
            expect(id('attributionSection').hidden).toBe(false);
            if (!reload) {
                const fitted = height();
                expect(fitted).toBeGreaterThan(controlsHeight);
                expect(id('analysisPanel').scrollHeight).toBeLessThanOrEqual(id('analysisPanel').clientHeight + 1);
                adjust('ArrowDown');
                resultsHeight = height();
                expect(resultsHeight).toBeGreaterThan(fitted);
            }
            expect(height()).toBe(resultsHeight);
            await resize(1280, 330);
            expect(height()).toBeLessThan(resultsHeight);
            await resize(1280, 900);
            expect(height()).toBe(resultsHeight);
            if (reload) adjust('Enter');
            id('contributionSegmented').querySelector<HTMLButtonElement>('[data-rule="nearest"]')!.click();
            await settle();
            expect(height()).toBe(controlsHeight);
            if (reload) adjust('Enter');
        } finally {
            ui.dispose();
            cleanup();
        }
    }
});

it('keeps Monthly, the study mode and map tools independent across inspector placements', async () => {
    const { id, input, box, click, selected, resize, cleanup } = await mountWorkspace();
    const checkAction = (name: string, enabled: boolean) => {
        expect(box(name).width).toBeGreaterThan(0);
        expect(id(name).matches(':enabled')).toBe(enabled);
    };
    const checkCityLayout = () => {
        const sections = [...id('cityView').querySelectorAll(':scope > section')];
        expect(sections.map(section => section.querySelector('h3')!.textContent))
            .toEqual(['Analysis period', 'Daily window', 'Shadow duration']);
        for (const [index, section] of sections.entries()) {
            const style = getComputedStyle(section);
            expect(style.borderTopWidth).toBe('0px');
            expect(style.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
            expect(style.backgroundColor).not.toBe(getComputedStyle(id('periodPreset')).backgroundColor);
            if (index) {
                expect(section.getBoundingClientRect().top).toBeGreaterThan(sections[index - 1].getBoundingClientRect().bottom);
            }
        }
        expect(box('analysisTab').width).toBeCloseTo(box('toggleMonthly').width, 0);
        expect(box('analysisTab').width).toBeGreaterThan(box('inspectorTabs').width * 0.4);
        const metric = box('metricSegmented');
        const run = box('computeInstant');
        for (const button of id('metricSegmented').querySelectorAll('button')) {
            const label = document.createRange();
            label.selectNodeContents(button);
            expect(label.getClientRects().length).toBe(1);
            expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth + 1);
        }
        expect(metric.top).toBeCloseTo(run.top, 0);
        expect(metric.height).toBeCloseTo(run.height, 0);
        expect(metric.left).toBeCloseTo(box('periodPreset').left, 0);
        expect(run.right).toBeCloseTo(box('periodPreset').right, 0);
        expect(run.left - metric.right).toBeGreaterThan(0);
        expect(run.left - metric.right).toBeLessThanOrEqual(12);
    };
    const checkGuide = async (tool: string) => {
        const before = box('inspectorDrawer');
        click(tool);
        await settle();
        const guide = box('mapGuide');
        const drawer = box('inspectorDrawer');
        expect(guide.width).toBeGreaterThan(0);
        expect(drawer.top).toBe(before.top);
        expect(drawer.height).toBe(before.height);
        expect(guide.left).toBeGreaterThanOrEqual(box('app').left);
        const legend = box('legendPanel');
        if (box('app').height <= 520) {
            expect(guide.left + guide.width / 2).toBeCloseTo(legend.left + legend.width / 2, 0);
            expect(guide.bottom).toBeLessThan(legend.top);
            expect(guide.right).toBeLessThan(drawer.left);
        } else {
            expect(guide.left + guide.width / 2).toBeCloseTo(box('app').left + box('app').width / 2, 0);
            expect(guide.right).toBeLessThan(legend.left);
            expect(guide.bottom).toBeCloseTo(legend.bottom, 0);
            expect(guide.top).toBeGreaterThan(drawer.bottom);
        }
        expect(guide.top).toBeGreaterThan(id('modes').closest('nav')!.getBoundingClientRect().bottom);
        const cancel = box('cancelTool');
        expect(document.elementFromPoint(cancel.x + cancel.width / 2, cancel.y + cancel.height / 2)).toBe(id('cancelTool'));
        click('cancelTool');
        await settle();
        expect(box('mapGuide').height).toBe(0);
        expect(box('inspectorDrawer').top).toBe(before.top);
    };
    const checkProgress = () => {
        const banner = box('computeBanner');
        const map = box('app');
        expect(banner.width).toBeGreaterThan(0);
        expect(banner.top).toBeGreaterThanOrEqual(map.top);
        expect(banner.bottom).toBeLessThanOrEqual(map.bottom);
        const legend = box('legendPanel');
        if (map.width >= 961 && map.height <= 520) {
            expect(banner.x + banner.width / 2).toBeCloseTo(legend.x + legend.width / 2, 0);
            expect(banner.bottom).toBeLessThan(legend.top);
        } else if (map.width >= 961) {
            expect(banner.x + banner.width / 2).toBeCloseTo(map.x + map.width / 2, 0);
            expect(banner.bottom).toBeCloseTo(legend.bottom, 0);
        } else if (legend.top - map.top >= 122) {
            expect(banner.x + banner.width / 2).toBeCloseTo(map.x + map.width / 2, 0);
            expect(legend.top - banner.bottom).toBeGreaterThan(0);
            expect(legend.top - banner.bottom).toBeLessThanOrEqual(16);
        }
        expect(id('computeBanner').querySelector('.autk-progress-spinner')!.clientWidth).toBeGreaterThan(0);
        const navigation = id('modes').closest('nav')!.getBoundingClientRect();
        for (const other of [box('inspectorContent'), box('legendPanel'), navigation, box('mapGuide')]) {
            if (!other.width || !other.height) continue;
            expect(banner.bottom <= other.top || banner.top >= other.bottom ||
                banner.right <= other.left || banner.left >= other.right).toBe(true);
        }
        const cancel = box('cancelShadow');
        expect(document.elementFromPoint(cancel.x + cancel.width / 2, cancel.y + cancel.height / 2)).toBe(id('cancelShadow'));
        expect(id('computeInstant').matches(':disabled')).toBe(true);
        expect(box('computeInstant').width).toBe(0);
    };
    id('loading-overlay').hidden = true;
    id('legendSlot').innerHTML = '<div class="autk-color-key"><strong>Gross shadow (min)</strong><div class="autk-color-ramp"></div><div class="autk-color-ticks"></div></div>';
    history.replaceState(null, '', '#mode=area&monthly=1&hours=3');
    const app = new ShadowsApp();
    let callbacks: Parameters<ShadowsApp['setCallbacks']>[0] = {};
    const roiTool = vi.fn();
    const pick = vi.fn();
    const changed = vi.fn();
    const mask = vi.fn(() => true);
    const showAttribution = vi.fn();
    const attribute = vi.fn(async (_start: string, _hours: number, _days: number, rule: string) => ({
        rule, unionShadowedAreaM2: 10, sumAttributedAreaM2: 10,
        contributions: [{ sourceId: '1428', weightedAreaM2: 10 }],
    }));
    const setWeights = vi.spyOn(app, 'setMonthlyWeights');
    const samples = MONTH_LABELS.map((month, i) => ({
        month, monthIndex: i + 1, weightedAreaM2: 10000, weight: 1, score: 10000,
    }));
    const requests: unknown[][] = [];
    let finish!: () => void;
    let signal: AbortSignal | undefined;
    Object.assign(app, {
        setCallbacks: (next: typeof callbacks) => { callbacks = next; },
        setRoiTool: roiTool,
        setBuildingEditPickMode: pick,
        setAreaMaskActive: mask,
        computeRoiAttribution: attribute,
        showBuildingAttribution: showAttribution,
        setImpactReference: vi.fn(),
        getPreviewDisplayRange: () => ({ min: 0, max: 180, minutes: 180 }),
        setDisplayRange: changed,
        computeMonthlyProfile: async (year: number, time: string, hours: number, options: { signal: AbortSignal }) => {
            requests.push([year, time, hours]);
            signal = options.signal;
            await new Promise<void>(resolve => { finish = resolve; });
            if (options.signal.aborted) return;
            callbacks.onMonthlyChange!(samples, 120000);
            return { samples, totalScore: 120000 };
        },
    });
    await resize(1280, 840);
    const ui = initUi(app);
    const legacyImpactKey = 'shadows.inspector.desktop.scenario.analysis';
    try {
        localStorage.setItem(legacyImpactKey, JSON.stringify({ height: 722 }));
        localStorage.setItem('shadows.inspector.desktop.scenario.monthly', JSON.stringify({ height: 738 }));
        await settle();
        expect(selected('toggleMonthly')).toBe('true');
        expect(id('modeArea').getAttribute('aria-pressed')).toBe('true');
        expect(box('monthlyPanel').height).toBeGreaterThan(0);
        expect(input('runMonthly').disabled).toBe(true);
        const emptyHeight = box('inspectorDrawer').height;
        expect(emptyHeight).toBeLessThan(320);
        expect(box('inspectorDrawer').bottom).toBeLessThan(box('legendPanel').top);
        callbacks.onMonthlyChange!(samples, 120000);
        await settle();
        expect(id('monthlyPanel').querySelectorAll('svg').length).toBe(2);
        expect(box('scoreChartHost').bottom).toBeLessThan(box('inspectorDrawer').bottom);
        expect(box('toggleWeights').top).toBeGreaterThan(box('scoreChartHost').bottom);
        expect(box('toggleWeights').bottom).toBeLessThan(box('monthlyPanel').bottom);
        const desktopChartHeight = box('scoreChartHost').height;
        click('toggleWeights');
        await settle();
        expect(box('inspectorDrawer').height).toBeGreaterThan(emptyHeight);
        expect(box('inspectorDrawer').bottom).toBeLessThan(box('legendPanel').top);
        expect(id('monthlyPanel').scrollHeight).toBeGreaterThan(id('monthlyPanel').clientHeight);
        expect(id('inspectorContent').scrollHeight).toBeLessThanOrEqual(id('inspectorContent').clientHeight + 1);
        const weight = id('monthlyWeightsGrid').querySelector('input')!;
        checkAction('runMonthly', false);
        const initialTop = box('runMonthly').top;
        for (const value of ['0.5', '-1', '', '2', '0.5']) {
            weight.value = value;
            weight.dispatchEvent(new Event('input', { bubbles: true }));
            checkAction('runMonthly', value === '0.5');
            expect(box('runMonthly').top).toBe(initialTop);
        }
        expect(setWeights).not.toHaveBeenCalled();
        click('runMonthly');
        expect(setWeights).toHaveBeenCalledTimes(1);
        expect(app.getMonthlyWeights()[0]).toBe(0.5);
        checkAction('runMonthly', false);
        expect(requests).toEqual([]);
        click('toggleWeights');
        const chart = id('areaChartHost');
        click('closeInspector');
        expect(id('inspectorDrawer').inert).toBe(true);
        expect(id('modeArea').getAttribute('aria-pressed')).toBe('true');
        click('toggleInspector');
        id('toggleMonthly').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        expect(selected('analysisTab')).toBe('true');
        expect(document.activeElement).toBe(id('analysisTab'));
        expect(id('inspectorTabs').children.length).toBe(2);
        checkAction('clearRoi', false);
        checkAction('runAttribution', false);
        const overlap = document.querySelector<HTMLButtonElement>('[data-rule="overlap"]')!;
        const nearest = document.querySelector<HTMLButtonElement>('[data-rule="nearest"]')!;
        expect(overlap.getAttribute('aria-pressed')).toBe('true');
        expect(nearest.getAttribute('aria-pressed')).toBe('false');
        checkAction('modeScenario', false);
        expect(id('runAttribution').textContent).toBe('Run');
        expect(id('legendPanel').contains(id('displayPanel'))).toBe(true);
        expect(id('displayPanel').querySelector('summary')!.textContent).toBe('Color range');
        id('displayPanel').querySelector('summary')!.click();
        await settle();
        expect(box('inspectorDrawer').height).toBeLessThan(400);
        expect(box('inspectorDrawer').bottom).toBeLessThan(box('legendPanel').top);
        expect(new URLSearchParams(location.hash.slice(1)).has('monthly')).toBe(false);
        for (const [width, height] of [[1024, 768], [390, 844], [320, 568], [844, 390]]) {
            await resize(width, height);
            if (width <= 960) {
                const rail = document.querySelector<HTMLButtonElement>('.autk-grid-toggle')!;
                if (rail.getAttribute('aria-expanded') === 'false') rail.click();
                await settle();
                expect(box('contributionSegmented').top).toBeCloseTo(box('runAttribution').top, 0);
                expect(box('contributionSegmented').height).toBeCloseTo(box('runAttribution').height, 0);
                const canvas = id('app').querySelector('canvas')!;
                const bounds = canvas.getBoundingClientRect();
                expect(bounds.top).toBe(box('titleSlot').bottom);
                expect(bounds.bottom).toBe(box('workspace').bottom);
                expect(box('legendPanel').bottom).toBeLessThan(box('inspectorContent').top);
                const openTop = box('legendPanel').top;
                rail.click();
                await settle();
                expect(box('legendPanel').top).toBeGreaterThan(openTop);
                expect(canvas.getBoundingClientRect().height).toBe(bounds.height);
                expect(document.elementFromPoint(bounds.x + bounds.width / 2, openTop)).toBe(canvas);
                rail.click();
                await settle();
                expect(canvas.getBoundingClientRect().height).toBe(bounds.height);
                expect(id('titleSlot').querySelector('button')).toBeNull();
                expect(box('titleSlot').width).toBeCloseTo(width, 0);
            }
            expect(id('legendPanel').scrollWidth).toBeLessThanOrEqual(id('legendPanel').clientWidth + 1);
            for (const name of ['displayMin', 'displayMax']) {
                id(name).scrollIntoView({ block: 'nearest' });
                await settle();
                const rect = box(name);
                expect(rect.width).toBeGreaterThan(100);
                expect(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)).toBe(id(name));
            }
        }
        input('displayMin').value = '15';
        input('displayMin').dispatchEvent(new Event('input'));
        expect(changed).toHaveBeenCalledWith(15, 180);
        id('displayPanel').querySelector('summary')!.click();
        await resize(390, 844);
        expect(box('cityView').height).toBe(0);
        click('modeExplore');
        expect(id('cityView').contains(id('computeInstant'))).toBe(true);
        expect(id('cityView').textContent).not.toContain('Calculation details');
        expect(id('cityView').querySelector('.autk-edit-summary')).toBeNull();
        expect(box('periodEditor').height).toBeGreaterThan(0);
        checkCityLayout();
        await resize(320, 568);
        checkCityLayout();
        await resize(390, 844);
        expect(selected('analysisTab')).toBe('true');
        const hours = () => new URLSearchParams(location.hash.slice(1)).get('hours');
        input('shadowHours').value = '25';
        input('shadowHours').dispatchEvent(new Event('change'));
        click('computeInstant');
        expect(hours()).toBe('3');
        expect(id('computeBanner').hidden).toBe(true);
        input('windowPreset').value = 'morning';
        input('windowPreset').dispatchEvent(new Event('change'));
        expect(input('startTime').value).toBe('08:00');
        expect(input('shadowHours').value).toBe('4');
        input('shadowHours').value = '6';
        input('shadowHours').dispatchEvent(new Event('change'));
        expect(input('windowPreset').value).toBe('custom');
        await settle();
        expect(hours()).toBe('6');
        expect(document.getElementById('outdated')).toBeNull();
        expect(input('displayMax').value).toBe('180');
        click('modeArea');
        expect(box('cityView').height).toBe(0);
        expect(hours()).toBe('6');
        click('drawRoiPoly');
        await settle();
        expect(roiTool).toHaveBeenLastCalledWith('polygon');
        const hint = document.createRange();
        hint.selectNodeContents(id('drawHint'));
        expect(hint.getClientRects()).toHaveLength(1);
        expect(box('mapGuide').bottom).toBeLessThan(box('legendPanel').top);
        expect(box('cancelTool').right).toBeLessThanOrEqual(box('app').right);
        expect(box('inspectorContent').height).toBe(0);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        expect(roiTool).toHaveBeenLastCalledWith('none');
        expect(box('inspectorContent').height).toBeGreaterThan(0);
        const impactOption = id('modes').querySelector('select')!.options[2];
        expect(impactOption.disabled).toBe(true);
        callbacks.onMetricsChange!(null, true);
        callbacks.onRoiChange!([[-74, 40.7], [-74, 40.71], [-73.99, 40.71]]);
        checkAction('runAttribution', true);
        expect(id('areaView').querySelector('h3')!.textContent).toBe('Study area');
        expect(box('runAttribution').bottom).toBeLessThanOrEqual(box('analysisPanel').bottom);
        click('runAttribution');
        click('cancelShadow');
        await settle();
        expect(impactOption.disabled).toBe(true);
        expect(showAttribution).not.toHaveBeenCalled();
        nearest.click();
        expect(nearest.getAttribute('aria-pressed')).toBe('true');
        expect(attribute).toHaveBeenCalledTimes(1);
        click('runAttribution');
        await settle();
        const ranking = id('attributionSection');
        expect(box('attributionSection').top - box('runAttribution').bottom).toBeGreaterThanOrEqual(12);
        const details = ranking.querySelector('details')!;
        const summary = details.querySelector('summary')!;
        expect(summary.textContent).toBe('Top contributors');
        expect(getComputedStyle(details).borderTopWidth).toBe('0px');
        expect(getComputedStyle(details).backgroundColor).toBe(getComputedStyle(id('areaView').querySelector('section')!).backgroundColor);
        expect(details.open).toBe(true);
        const expandedHeight = ranking.offsetHeight;
        summary.click();
        await settle();
        expect(details.open).toBe(false);
        expect(ranking.offsetHeight).toBeLessThan(expandedHeight);
        checkAction('runAttribution', true);
        expect(impactOption.disabled).toBe(true);
        click('modeScenario');
        expect(id('areaView').hidden).toBe(false);
        overlap.click();
        expect(ranking.hidden).toBe(true);
        expect(impactOption.disabled).toBe(true);
        expect(attribute).toHaveBeenCalledTimes(2);
        click('runAttribution');
        expect(input('modeScenario').disabled).toBe(true);
        await settle();
        expect(impactOption.disabled).toBe(false);
        expect(ranking.hidden).toBe(false);
        expect(details.open).toBe(false);
        summary.click();
        await settle();
        expect(ranking.offsetHeight).toBe(expandedHeight);
        expect(attribute).toHaveBeenLastCalledWith('2024-06-21T08:00', 6, 1, 'overlap', expect.any(Object));
        expect(showAttribution).toHaveBeenLastCalledWith(expect.objectContaining({ rule: 'overlap' }));
        mask.mockClear();
        click('modeScenario');
        expect(mask).not.toHaveBeenCalled();
        expect(id('displayPanel').hidden).toBe(true);
        expect(document.getElementById('pickBuilding')).toBeNull();
        expect(pick).toHaveBeenLastCalledWith(true);
        expect(id('modeScenario').getAttribute('aria-pressed')).toBe('true');
        expect(id('scenarioView').hidden).toBe(false);
        expect(box('cityView').height).toBe(0);
        expect(hours()).toBe('6');
        expect(id('areaView').hidden).toBe(true);
        checkAction('compareScenario', false);
        checkAction('resetScenario', false);
        click('toggleMonthly');
        await settle();
        expect(new URLSearchParams(location.hash.slice(1)).get('monthly')).toBe('1');
        expect(id('areaChartHost')).toBe(chart);
        expect(weight.value).toBe('0.5');
        expect(id('monthlyCharts').hidden).toBe(true);
        expect(requests).toEqual([[2024, '08:00', 6]]);
        expect(signal?.aborted).toBe(false);
        checkProgress();
        for (const [w, h] of [[320, 568], [844, 390], [1024, 480], [1024, 768], [1280, 840], [390, 844]]) {
            await resize(w, h);
            checkProgress();
        }
        document.querySelector<HTMLButtonElement>('.autk-grid-toggle')!.click();
        await settle();
        expect(box('inspectorContent').height).toBe(0);
        checkProgress();
        click('cancelShadow');
        expect(signal?.aborted).toBe(true);
        finish();
        await settle();
        expect(id('monthlyStatus').textContent).toContain('canceled');
        expect(id('computeBanner').hidden).toBe(true);
        expect(box('computeInstant').width).toBe(0);
        document.querySelector<HTMLButtonElement>('.autk-grid-toggle')!.click();
        click('analysisTab');
        click('toggleMonthly');
        await settle();
        expect(signal?.aborted).toBe(false);
        finish();
        await settle();
        expect(id('monthlyStatus').textContent).toBe('');
        expect(box('scoreChartHost').height).toBeGreaterThanOrEqual(126);
        const handle = document.querySelector<HTMLElement>('[role="separator"][aria-label="Resize Inspector"]')!;
        handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        await settle();
        expect(box('scoreChartHost').height).toBeGreaterThan(desktopChartHeight);
        expect(box('scoreChartHost').bottom).toBeLessThanOrEqual(box('monthlyPanel').bottom);
        expect(id('scoreChartHost').querySelector('svg')!.getBoundingClientRect().height).toBeCloseTo(box('scoreChartHost').height, 0);
        await resize(1280, 840);
        expect(selected('toggleMonthly')).toBe('true');
        expect(id('modeScenario').getAttribute('aria-pressed')).toBe('true');
        expect(id('areaChartHost')).toBe(chart);
        expect(box('monthlyPanel').bottom - box('weightsDrawer').bottom).toBeLessThanOrEqual(20);
        click('modeExplore');
        await settle();
        expect(selected('analysisTab')).toBe('true');
        expect(id('cityView').hidden).toBe(false);
        expect(box('computeInstant').width).toBeGreaterThan(0);
        checkCityLayout();
        expect(id('analysisPanel').scrollHeight).toBeLessThanOrEqual(id('analysisPanel').clientHeight + 1);
        const metrics = {
            mode: 'gross' as const, validCells: 300, noDataCells: 0, totalAreaM2: 12000,
            shadowedAreaM2: 3000, shadowFraction: 0.25, meanValue: 60, maxValue: 180, windowMinutes: 240,
        };
        callbacks.onMetricsChange!(metrics, true);
        expect(id('cityView').hidden).toBe(false);
        expect(id('cityView').textContent).not.toContain('Time-weighted shade');
        click('toggleMonthly');
        await settle();
        expect(requests).toHaveLength(2);
        click('modeArea');
        checkAction('clearRoi', true);
        await checkGuide('drawRoiPoly');
        await resize(961, 640);
        await checkGuide('drawRoiPoly');
        await resize(1024, 480);
        await checkGuide('drawRoiPoly');
        await resize(1280, 840);
        expect(document.getElementById('roiMetrics')).toBeNull();
        expect(box('attributionSection').top - box('runAttribution').bottom).toBeGreaterThanOrEqual(12);
        expect(id('areaView').textContent).not.toContain('of union');
        expect(attribute).toHaveBeenCalledTimes(3);
        expect(showAttribution).toHaveBeenCalledTimes(3);
        checkAction('modeScenario', true);
        checkAction('runAttribution', true);
        await settle();
        expect(id('analysisPanel').scrollHeight).toBeLessThanOrEqual(id('analysisPanel').clientHeight + 1);
        expect(box('inspectorDrawer').bottom).toBeLessThan(box('legendPanel').top);
        click('modeScenario');
        await settle();
        expect(box('analysisPanel').bottom - box('compareScenario').bottom).toBeLessThanOrEqual(12);
        const emptyImpactHeight = box('inspectorDrawer').height;
        checkAction('compareScenario', false);
        checkAction('resetScenario', false);
        expect(pick).toHaveBeenLastCalledWith(true);
        Object.assign(app, {
            getSelectedBuildingHeight: () => 45,
            getSelectedBuildingSourceId: () => '1428',
            addScenarioEdit: (edit: { kind: 'replace'; sourceId: string; heightMeters: number }) => {
                callbacks.onScenarioChange!([edit], null, true);
            },
            compareScenario: async () => ({
                mode: 'gross', baseline: metrics, proposed: { ...metrics, shadowedAreaM2: 3500 },
                netAreaDeltaM2: 500, addedAreaM2: 600, removedAreaM2: 100,
                maxAdded: 10, maxRemoved: 15, affectedOver30MinM2: 0, affectedOver60MinM2: 0,
            }),
        });
        const select = vi.spyOn(app, 'selectBuilding').mockImplementation(id => callbacks.onScenarioChange!([], id, false));
        callbacks.onScenarioChange!([], '1428', false);
        await settle();
        expect(box('inspectorDrawer').height).toBeGreaterThan(emptyImpactHeight);
        click('closeBuilding');
        await settle();
        expect(box('inspectorDrawer').height).toBe(emptyImpactHeight);
        expect(select).toHaveBeenCalledWith(null);
        expect(id('buildingEditor').hidden).toBe(true);
        callbacks.onScenarioChange!([], '1428', false);
        expect(input('selectedBuildingHeight').value).toBe('45');
        expect(box('proposal').height).toBeGreaterThan(0);
        expect(input('replaceSelected').disabled).toBe(true);
        input('selectedBuildingHeight').value = '80';
        input('selectedBuildingHeight').dispatchEvent(new Event('input'));
        click('replaceSelected');
        checkAction('compareScenario', true);
        checkAction('resetScenario', true);
        expect(id('scenarioEditsList').textContent).toContain('80 m');
        click('compareScenario');
        checkAction('compareScenario', false);
        expect(input('runAttribution').disabled).toBe(true);
        await settle();
        checkAction('compareScenario', false);
        expect(input('runAttribution').disabled).toBe(false);
        expect(input('runMonthly').disabled).toBe(true);
        expect(id('scenarioMetrics').textContent).toContain('+500 m²');
        expect(id('scenarioMetrics').querySelector('details')).toBeNull();
        expect(box('inspectorDrawer').bottom).toBeLessThan(box('legendPanel').top);

        click('modeArea');
        checkAction('modeScenario', false);
        await resize(961, 640);
        const side = id('inspectorDrawer').querySelector<HTMLElement>('[data-edge="left"]')!;
        side.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        await settle();
        expect(box('inspectorDrawer').width).toBeGreaterThan(500);
        await checkGuide('drawRoiPoly');
        side.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    } finally {
        localStorage.removeItem(legacyImpactKey);
        localStorage.removeItem('shadows.inspector.desktop.scenario.monthly');
        ui.dispose();
        cleanup();
    }
});
