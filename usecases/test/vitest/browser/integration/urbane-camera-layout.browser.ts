import { afterEach, expect, it } from 'vitest';

let frame: HTMLIFrameElement;
afterEach(() => frame?.remove());

it('keeps the Urbane map viewport fixed when entering impact mode', async () => {
    const html = await (await fetch('/usecases/src/urbane/main.html')).text();
    const page = new DOMParser().parseFromString(html, 'text/html');
    page.querySelectorAll('script').forEach(script => script.remove());
    const base = page.createElement('base');
    base.href = '/usecases/src/urbane/';
    page.head.prepend(base);
    frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;top:0;left:0;width:1200px;height:800px;border:0';
    frame.srcdoc = '<!doctype html>' + page.documentElement.outerHTML;
    await new Promise<void>(resolve => { frame.onload = () => resolve(); document.body.append(frame); });
    const doc = frame.contentDocument!;
    const app = doc.querySelector<HTMLElement>('#app')!;
    const stage = doc.querySelector<HTMLElement>('#app > canvas')!;
    const explore = doc.querySelector<HTMLElement>('#exploreTools')!;
    const views = doc.querySelector<HTMLElement>('#impactViews')!;
    doc.getElementById('loading-overlay')!.hidden = true;
    const inspector = doc.getElementById('inspectorDrawer')!;
    const dock = doc.querySelector<HTMLElement>('.display-card')!;
    const legend = doc.createElement('div');
    legend.style.cssText = 'width:250px;height:80px;max-width:100%';
    doc.getElementById('legendSlot')!.append(legend);
    const key = doc.getElementById('legendPanel')!;
    const bounds = (element: Element) => element.getBoundingClientRect();
    function checkLegend() {
        const card = bounds(key);
        expect(card.width).toBeGreaterThan(200);
        expect(card.width).toBeLessThanOrEqual(250);
        expect(card.right).toBeCloseTo(bounds(inspector).right);
        expect(card.top).toBeGreaterThan(bounds(inspector).bottom);
        expect(card.left).toBeGreaterThan(bounds(dock).right);
        expect(card.bottom).toBeCloseTo(bounds(dock).bottom);
        expect(card.bottom).toBeLessThanOrEqual(bounds(stage).bottom);
        expect(bounds(legend).height).toBeGreaterThan(0);
        expect(bounds(legend).bottom).toBeLessThanOrEqual(card.bottom);
    }
    for (const width of [1440, 1200, 1051, 1024, 961]) {
        frame.style.width = `${width}px`;
        for (const expanded of [false, true]) {
            app.classList.toggle('compare-expanded', expanded);
            app.classList.remove('impact-mode');
            legend.style.height = '80px';
            explore.hidden = false;
            views.hidden = true;
            const before = stage.getBoundingClientRect();
            checkLegend();
            const guide = doc.querySelector<HTMLElement>('#mapGuide')!.getBoundingClientRect();
            expect(guide.left).toBeGreaterThanOrEqual(before.left);
            expect(guide.right).toBeLessThanOrEqual(before.right);
            expect(doc.querySelector('.mode-bar .workflow-steps')).not.toBeNull();
            const nav = doc.querySelector('.mode-bar')!.getBoundingClientRect();
            expect(nav.bottom).toBeLessThanOrEqual(guide.top);
            expect(guide.bottom).toBeLessThanOrEqual(inspector.getBoundingClientRect().top);
            expect(inspector.getBoundingClientRect().bottom).toBeLessThanOrEqual(dock.getBoundingClientRect().top);
            for (const id of ['toggleInspectorBtn', 'closeInspectorBtn', 'showNeighborhoods']) {
                const control = doc.getElementById(id)!;
                const rect = control.getBoundingClientRect();
                const hit = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                expect(control.contains(hit)).toBe(true);
            }
            app.classList.add('impact-mode');
            explore.hidden = true;
            views.hidden = false;
            for (const height of [130, 170]) {
                legend.style.height = height + 'px';
                expect(bounds(inspector).height).toBeGreaterThan(100);
                checkLegend();
            }
            const after = stage.getBoundingClientRect();
            expect(inspector.getBoundingClientRect().bottom).toBeLessThanOrEqual(dock.getBoundingClientRect().top);
            expect(after.left).toBeCloseTo(before.left);
            expect(after.top).toBeCloseTo(before.top);
            expect(after.width).toBeCloseTo(before.width);
            expect(after.height).toBeCloseTo(before.height);
        }
    }
});
