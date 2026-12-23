import { expect, it } from 'vitest';
import { ShadowsApp } from '../../../../src/shadows/src/app';
import { initUi as mountShadows } from '../../../../src/shadows/src/ui';
import type { UrbaneApp } from '../../../../src/urbane/src/app';
import { initUi as mountUrbane } from '../../../../src/urbane/src/ui';

function startUrbane() {
    const app = {
        datasets: ['subway'], weights: [1], skyExposureWeight: 0, invertedFields: new Set(), uploadedIndicators: [],
        activeDimensions: ['compute.score', 'sjoin.count.subway'], thematicColumn: 'compute.score',
        currentLevel: 'neighborhoods', selectedNeighIds: [], selectedBuildingIds: [], neighborhoodNames: [],
        onChange() {}, setBasemap() {},
    };
    return mountUrbane(app as unknown as UrbaneApp);
}

function startShadows() {
    const app = new ShadowsApp();
    Object.assign(app, { setRoiTool() {}, setAreaMaskActive() {} });
    return mountShadows(app).dispose;
}

async function controls(name: 'urbane' | 'shadows') {
    const html = await fetch('/usecases/src/' + name + '/main.html').then(response => response.text());
    const page = new DOMParser().parseFromString(html, 'text/html');
    page.querySelectorAll('script').forEach(script => script.remove());
    document.body.className = page.body.className;
    document.body.innerHTML = page.body.innerHTML;
    document.body.style.width = '1280px';
    document.getElementById('loading-overlay')!.hidden = true;
    const sheet = document.createElement('link');
    sheet.rel = 'stylesheet';
    sheet.href = '/usecases/src/' + name + '/main.css';
    await new Promise<void>((resolve, reject) => {
        sheet.onload = () => resolve();
        sheet.onerror = reject;
        document.head.append(sheet);
    });
    const urbane = name === 'urbane';
    const dispose = urbane ? startUrbane() : startShadows();
    async function settle() {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const transitions = document.getAnimations().filter(animation => animation instanceof CSSTransition);
        await Promise.allSettled(transitions.map(animation => animation.finished));
    }
    const style = (selector: string) => {
        const css = getComputedStyle(document.querySelector(selector)!);
        return {
            font: css.font, height: css.height, padding: css.padding, gap: css.gap, background: css.backgroundColor,
            color: css.color, border: css.border, radius: css.borderRadius, shadow: css.boxShadow,
            opacity: css.opacity, appearance: css.appearance, cursor: css.cursor,
        };
    };
    try {
        if (urbane) document.getElementById('csvTab')!.click();
        await document.fonts.ready;
        await settle();
        for (const el of document.querySelectorAll('button, select, input')) {
            expect(el.matches([
                'button.autk-btn', 'button.autk-tab', 'button.autk-drawer-close', '.autk-segmented > button',
                'select.autk-select', 'input.autk-input', '.autk-checkbox > input', '.autk-control-row > input[type=range]',
                '.autk-field > input[type=range]',
            ].join(',')), el.outerHTML).toBe(true);
        }
        const desktop = {
            toolbar: style('nav'), active: style('nav .autk-segmented button'),
            badge: style('nav .autk-step-badge'), disabled: style('nav .autk-segmented button:nth-child(3)'),
            inspector: style('nav .autk-drawer-trigger'), close: style('.autk-drawer-close'),
            tab: style('.autk-tab[aria-selected=true]'), field: style(urbane ? '#csvLabel' : '#shadowDays'),
            dropdown: style(urbane ? '#csvAggregation' : '#periodPreset'),
        };
        if (urbane) expect(style('#thematicSelect')).toEqual(desktop.dropdown);
        document.body.style.width = '390px';
        // ResizeObserver can deliver the toolbar's new width after the workspace itself resizes.
        const picker = document.querySelector<HTMLElement>('nav .autk-compact-choice')!;
        const deadline = performance.now() + 3000;
        while (!picker.offsetHeight && performance.now() < deadline) {
            await new Promise(requestAnimationFrame);
        }
        expect(picker.offsetHeight, name + ' mobile picker must be visible').toBeGreaterThan(0);
        await settle();
        return { ...desktop, mobileToolbar: style('nav'), picker: style('nav .autk-compact-choice') };
    } finally {
        dispose();
        sheet.remove();
        document.body.replaceChildren();
        document.body.removeAttribute('class');
        document.body.removeAttribute('style');
    }
}

it('uses the same standard controls in Urbane and Shadows on desktop and mobile', async () => {
    const original = location.href;
    try {
        const urbane = await controls('urbane');
        history.replaceState(null, '', original);
        const shadows = await controls('shadows');
        for (const key of Object.keys(urbane) as (keyof typeof urbane)[]) {
            for (const prop of Object.keys(urbane[key]) as (keyof typeof urbane[typeof key])[]) {
                expect(urbane[key][prop], key + '.' + prop).toBe(shadows[key][prop]);
            }
        }
    } finally {
        history.replaceState(null, '', original);
    }
});
