import { test as base } from '@playwright/test';
import { collectCoverage } from '../../../test/coverage/collect.mjs';
export { expect, type Page } from '@playwright/test';

export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    if (browserName === 'chromium') await collectCoverage(page, () => use(page), 'autk-ui');
    else await use(page);
  },
});
