import { afterEach, expect, it } from 'vitest';

let frame: HTMLIFrameElement;
afterEach(() => frame?.remove());

it('anchors the loading spinner and keeps its animation when progress messages wrap or disappear', async () => {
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
    const spinner = doc.querySelector<HTMLElement>('#loading-spinner')!;
    for (const width of [1200, 400]) {
        frame.style.width = `${width}px`;
        const before = spinner.getBoundingClientRect();
        const animation = spinner.getAnimations({ subtree: true })[0];
        expect(animation).toBeDefined();
        for (const [message, note] of [
            ['Loading data…', ''],
            ['Computing sky exposure on the segmented Manhattan road network.', 'Preparing buildings, road viewpoints, and GPU resources. '.repeat(5)],
            ['', ''],
        ]) {
            doc.querySelector('#loading-text')!.textContent = message;
            doc.querySelector('#loading-note')!.textContent = note;
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            const after = spinner.getBoundingClientRect();
            expect(after.left).toBeCloseTo(before.left);
            expect(after.top).toBeCloseTo(before.top);
            expect(after.width).toBe(36);
            expect(after.height).toBe(36);
            expect(after.left + after.width / 2).toBeCloseTo(width / 2);
            expect(spinner.getAnimations({ subtree: true })[0]).toBe(animation);
        }
    }
});
