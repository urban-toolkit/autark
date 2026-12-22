/** Run the published UI examples in real documents, including the WebGPU map. */
export async function runWebGpuCases() {
    const checks: string[] = [];
    for (const name of ['move-panels', 'map-controls']) {
        const frame = document.createElement('iframe');
        frame.width = '1200';
        frame.height = '900';
        frame.src = '/gallery/src/autk-ui/' + name + '.html';
        const loaded = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
        document.body.append(frame);
        try {
            await loaded;
            const doc = frame.contentDocument!;
            async function waitFor(selector: string) {
                for (let pass = 0; pass < 200; pass++) {
                    const node = doc.querySelector<HTMLElement>(selector);
                    if (node) return node;
                    await new Promise(resolve => setTimeout(resolve, 50));
                }
                throw new Error(name + ' missing ' + selector + ' in ' + doc.querySelector('#app')?.textContent?.slice(0, 180));
            }
            if (name === 'move-panels') {
                const menu = await waitFor('[aria-label="Move District summary"]') as HTMLSelectElement;
                const notes = doc.querySelector('textarea')!;
                notes.value = 'Keep me';
                menu.value = 'bottom';
                menu.dispatchEvent(new Event('change'));
                if (!menu.closest('[data-workspace-region="bottom"]')) throw new Error('Panel did not move');
                doc.querySelector<HTMLButtonElement>('#main button')!.click();
                if (!notes.isConnected || notes.value !== 'Keep me' || menu.value !== 'right') throw new Error('Restore failed');
            } else {
                await waitFor('.autk-color-ramp');
                const draw = await waitFor('[data-selection-tool="rectangle"]');
                draw.click();
                if (draw.getAttribute('aria-pressed') !== 'true') throw new Error('Drawing unavailable');
                const layer = await waitFor('[aria-label="Show legend for Neighborhoods"]');
                layer.click();
                if (doc.querySelector('.autk-color-ramp')) throw new Error('Scale remained visible');
                layer.click();
                await waitFor('.autk-color-ramp');
            }
            frame.width = '390';
            await waitFor('[data-workspace-mode="mobile"]');
            if (doc.documentElement.scrollWidth > 390) throw new Error(name + ' overflowed its mobile host');
            checks.push(name);
        } finally {
            frame.remove();
        }
    }
    return { status: 'passed', checks };
}
