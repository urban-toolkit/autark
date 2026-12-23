import { expect, type Page } from './test';
import AxeBuilder from '@axe-core/playwright';

export async function load(page: Page, fixture: string) {
  await page.goto('/test/playwright/#' + fixture);
  await expect(page.locator('#example')).toHaveAttribute('data-ready', 'true');
}

export async function audit(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const problems = violations.map((rule) => [rule.id, rule.nodes.map((node) => [node.target, node.failureSummary])]);
  expect(problems).toEqual([]);
}
