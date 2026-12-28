/**
 * @file e2e/a11y.spec.js
 * @description Automated accessibility audit (axe-core: WCAG 2.x A/AA plus
 * best practices) of every page, in both themes, on desktop and phone sizes.
 * Colour contrast is only meaningful per theme, hence the matrix.
 */
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import fs from 'node:fs';
import path from 'node:path';

const postUrls = fs
  .readdirSync(path.resolve('public/posts'), { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => `/posts/${d.name}/`);
const URLS = ['/', '/posts/', '/about/', '/404.html', ...postUrls];

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

for (const theme of ['dark', 'light']) {
  for (const [device, viewport] of [
    ['desktop', { width: 1280, height: 900 }],
    ['phone', { width: 375, height: 740 }],
  ]) {
    test.describe(`accessibility: ${theme} theme, ${device}`, () => {
      test.use({ colorScheme: theme, viewport });

      test('no page has axe violations', async ({ page }) => {
        test.setTimeout(120_000);
        const problems = [];
        for (const url of URLS) {
          await page.goto(url);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
          for (const v of violations) {
            problems.push(`${url}  ${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`);
          }
        }
        expect(problems, problems.join('\n')).toEqual([]);
      });
    });
  }
}
