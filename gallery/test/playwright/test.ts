import { test as base, type Locator } from '@playwright/test';
import { collectCoverage } from '../../../test/coverage/collect.mjs';
export { expect } from '@playwright/test';

export const test = base.extend({
    page: async ({ page }, use) => {
        await collectCoverage(page, () => use(page));
    },
});

export async function mapPixels(canvas: Locator, locations: [number, number][]) {
    const image = await canvas.screenshot({ scale: 'css' });
    return canvas.page().evaluate(async ({ png, locations }) => {
        const frame = await createImageBitmap(await (await fetch('data:image/png;base64,' + png)).blob());
        const ctx = new OffscreenCanvas(frame.width, frame.height).getContext('2d')!;
        ctx.drawImage(frame, 0, 0);
        frame.close();
        return locations.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data]);
    }, { png: image.toString('base64'), locations });
}
