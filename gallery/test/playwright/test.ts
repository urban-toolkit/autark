import { test as base } from '@playwright/test';
import { collectCoverage } from '../../../test/coverage/collect.mjs';
export { expect } from '@playwright/test';

export const test = base.extend({
    page: async ({ page }, use) => {
        await collectCoverage(page, () => use(page));
    },
});
