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
    for (const width of [1200, 700, 400]) {
        frame.style.width = `${width}px`;
        for (const expanded of [false, true]) {
            app.classList.toggle('compare-expanded', expanded);
            app.classList.remove('impact-mode');
            explore.hidden = false;
            views.hidden = true;
            const before = stage.getBoundingClientRect();
            const guide = doc.querySelector<HTMLElement>('#mapGuide')!.getBoundingClientRect();
            expect(guide.left).toBeGreaterThanOrEqual(before.left);
            expect(guide.right).toBeLessThanOrEqual(before.right);
            expect(doc.querySelector('.mode-bar .workflow-steps')).not.toBeNull();
            app.classList.add('impact-mode');
            explore.hidden = true;
            views.hidden = false;
            const after = stage.getBoundingClientRect();
            expect(after.left).toBeCloseTo(before.left);
            expect(after.top).toBeCloseTo(before.top);
            expect(after.width).toBeCloseTo(before.width);
            expect(after.height).toBeCloseTo(before.height);
        }
    }
});
