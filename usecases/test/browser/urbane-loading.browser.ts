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
        // The shared spinner rotates on the element itself, so measure its layout box.
        const before = { left: spinner.offsetParent!.getBoundingClientRect().left + spinner.offsetLeft, top: spinner.offsetTop };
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
            const left = spinner.offsetParent!.getBoundingClientRect().left + spinner.offsetLeft;
            expect(left).toBeCloseTo(before.left);
            expect(spinner.offsetTop).toBe(before.top);
            expect(spinner.offsetWidth).toBe(34);
            expect(spinner.offsetHeight).toBe(34);
            expect(Math.abs(left + spinner.offsetWidth / 2 - width / 2)).toBeLessThanOrEqual(1);
            expect(spinner.getAnimations({ subtree: true })[0]).toBe(animation);
        }
    }
});
