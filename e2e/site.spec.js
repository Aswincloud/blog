/**
 * @file e2e/site.spec.js
 * @description Behavioural + build-output checks for the Hugo blog: theme
 * toggle, code copy, table of contents, mobile layout, document metadata,
 * feeds, and the response-header file shipped to Cloudflare.
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC = path.resolve('public');
const read = (rel) => fs.readFileSync(path.join(PUBLIC, rel), 'utf8');

/** Every post URL in the build, e.g. "/posts/good-night-alert/". */
const postUrls = () =>
  fs
    .readdirSync(path.join(PUBLIC, 'posts'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => `/posts/${d.name}/`);

/** Parse the `/*` block of a Cloudflare `_headers` file into {name: value}. */
function globalHeaders() {
  const out = {};
  let inGlobal = false;
  for (const line of read('_headers').split('\n')) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!line.startsWith(' ')) {
      inGlobal = line.trim() === '/*';
      continue;
    }
    if (!inGlobal) continue;
    const i = line.indexOf(':');
    out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

const LONG_POST = '/posts/status-page-that-survives-home/';

test.describe('theme toggle', () => {
  test('follows the OS, toggles, and remembers the choice', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const page = await context.newPage();
    await page.goto('/');
    const html = page.locator('html');
    await expect(html).toHaveAttribute('data-theme', 'light');

    const toggle = page.locator('.theme-toggle');
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to dark theme');
    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-label', 'Switch to light theme');

    // The explicit choice wins over the OS preference after a reload.
    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await context.close();
  });
});

test.describe('posts', () => {
  test('copy button puts the code block source on the clipboard', async ({ browser }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    await page.goto('/posts/good-night-alert/');
    const block = page.locator('.codeblock').first();
    const expected = (await block.locator('pre code').textContent()).replace(/\n$/, '');
    await block.locator('.codeblock__copy').click();
    await expect(block.locator('.codeblock__copy .label')).toHaveText('Copied');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(expected);
    await context.close();
  });

  test('copy result is announced, and a double click still resets the label', async ({ browser }) => {
    const context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await context.newPage();
    await page.goto('/posts/good-night-alert/');
    const btn = page.locator('.codeblock__copy').first();
    await btn.click();
    await btn.click(); // second click while the label still reads "Copied"
    await expect(page.getByRole('status')).toHaveText('Code copied to clipboard');
    await expect(btn.locator('.label')).toHaveText('Copy', { timeout: 5000 });
    await expect(btn).not.toHaveClass(/is-copied/);
    await context.close();
  });

  test('a failed copy says so instead of doing nothing', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('denied')) },
        configurable: true,
      });
      document.execCommand = () => false;
    });
    await page.goto('/posts/good-night-alert/');
    const btn = page.locator('.codeblock__copy').first();
    await btn.click();
    await expect(btn.locator('.label')).toHaveText('Copy failed');
    await expect(btn).not.toHaveClass(/is-copied/);
    await expect(page.getByRole('status')).toHaveText('Could not copy code');
  });

  test('long posts get a table of contents that jumps to headings', async ({ page }) => {
    await page.goto(LONG_POST);
    const toc = page.locator('details.toc');
    await expect(toc).toBeVisible();
    await toc.locator('summary').click();
    const first = toc.locator('a').first();
    const href = await first.getAttribute('href');
    expect(href).toMatch(/^#.+/);
    await first.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.locator(`[id="${href.slice(1)}"]`)).toBeInViewport();
  });

  test('pages without sections (About) have no table of contents', async ({ page }) => {
    await page.goto('/about/');
    await expect(page.locator('details.toc')).toHaveCount(0);
  });

  test('tables are wrapped in a focusable scroll region', async ({ page }) => {
    await page.goto(LONG_POST);
    const region = page.locator('.table-scroll').first();
    await expect(region.locator('table')).toBeVisible();
    await expect(region).toHaveAttribute('tabindex', '0');
    await expect(region).toHaveAttribute('role', 'region');
  });

  test('an edited post shows its updated date', async ({ page }) => {
    await page.goto('/posts/daily-ttnn-perf-monitoring/');
    await expect(page.locator('.article__meta')).toContainText(/Updated [A-Z][a-z]+ \d{1,2}, \d{4}/);
    const stamp = await page.locator('.article__meta time').last().getAttribute('datetime');
    const published = await page.locator('.article__meta time').first().getAttribute('datetime');
    expect(stamp > published).toBe(true);
  });
});

test.describe('fonts', () => {
  test('are self-hosted: pages make no third-party requests', async ({ page }) => {
    const external = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.protocol.startsWith('http') && url.host !== '127.0.0.1:4173') external.push(req.url());
    });
    for (const url of ['/', LONG_POST]) {
      await page.goto(url, { waitUntil: 'networkidle' });
    }
    expect(external).toEqual([]);

    // Both families actually load (a broken @font-face URL would fall back silently).
    const loaded = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, '').toLowerCase());
    });
    expect(loaded).toContain('inter');
    expect(loaded).toContain('jetbrains mono');
  });
});

test.describe('mobile layout', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('no page scrolls sideways on a phone', async ({ page }) => {
    for (const url of ['/', '/posts/', '/about/', ...postUrls()]) {
      await page.goto(url);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${url} overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
    }
  });
});

test.describe('document metadata', () => {
  test('posts carry article metadata and valid JSON-LD', async ({ page }) => {
    await page.goto('/posts/daily-ttnn-perf-monitoring/');
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'article');
    await expect(page.locator('meta[property="article:published_time"]')).toHaveAttribute('content', /^2026-10-27T/);
    await expect(page.locator('meta[property="article:modified_time"]')).toHaveAttribute('content', /^\d{4}-\d{2}-\d{2}T/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /^https:\/\/.+\.png$/);

    const ld = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    expect(ld['@type']).toBe('BlogPosting');
    expect(ld.headline).toBe(await page.locator('h1').textContent());
    expect(ld.datePublished).toMatch(/^2026-10-27T/);
    expect(ld.dateModified > ld.datePublished).toBe(true);
  });

  test('undated pages are not marked up as year-0001 articles', async ({ page }) => {
    await page.goto('/about/');
    await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
    await expect(page.locator('meta[property="article:published_time"]')).toHaveCount(0);
    await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
  });

  test('404 page is noindex and has no canonical URL', async ({ page }) => {
    await page.goto('/404.html');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  });
});

test.describe('build output', () => {
  test('RSS feed lists every post and nothing undated', () => {
    const rss = read('index.xml');
    const items = rss.split('<item>').length - 1;
    expect(items).toBe(postUrls().length);
    expect(rss).not.toContain('/about/');
    expect(rss).not.toContain(' 0001 ');
  });

  test('sitemap has no empty taxonomy pages; robots.txt points at it', () => {
    const sitemap = read('sitemap.xml');
    expect(sitemap).toContain('/about/');
    expect(sitemap).not.toContain('/tags/');
    expect(sitemap).not.toContain('/categories/');
    expect(fs.existsSync(path.join(PUBLIC, 'tags'))).toBe(false);
    expect(read('robots.txt')).toMatch(/^Sitemap: https:\/\/.+\/sitemap\.xml$/m);
  });

  test('_headers ships security headers and long-lived asset caching', () => {
    const h = globalHeaders();
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['permissions-policy']).toContain('camera=()');
    const csp = h['content-security-policy'];
    for (const directive of ["frame-ancestors 'none'", "base-uri 'self'", "object-src 'none'", "form-action 'self'"]) {
      expect(csp).toContain(directive);
    }

    // The immutable rules must only ever cover fingerprinted files.
    const raw = read('_headers');
    expect(raw).toMatch(/^\/css\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
    expect(raw).toMatch(/^\/js\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
    expect(raw).toMatch(/^\/fonts\/\*\n {2}Cache-Control: public, max-age=31536000, immutable$/m);
    for (const dir of ['css', 'js', 'fonts']) {
      for (const file of fs.readdirSync(path.join(PUBLIC, dir))) {
        expect(file, `${dir}/${file} is cached forever but is not fingerprinted`).toMatch(/\.[0-9a-f]{64}\.(css|js|woff2)$/);
      }
    }
  });
});

test.describe('content security policy', () => {
  // `serve` does not read _headers, so apply the shipped policy to every
  // document response here and make sure the site still works under it.
  test('site works with the shipped CSP applied and reports no violations', async ({ page }) => {
    const headers = globalHeaders();
    const violations = [];
    page.on('console', (msg) => {
      if (/content security policy/i.test(msg.text())) violations.push(msg.text());
    });
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
    });

    await page.goto(LONG_POST);
    await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);
    const before = await page.locator('html').getAttribute('data-theme');
    await page.locator('.theme-toggle').click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', before);
    await page.goto('/');
    await expect(page.locator('.card').first()).toBeVisible();
    expect(violations).toEqual([]);
  });
});
