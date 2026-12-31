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

  test('a choice made in one tab reaches the other open tabs', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const reading = await context.newPage();
    await reading.goto(LONG_POST);
    const other = await context.newPage();
    await other.goto('/');

    await other.locator('.theme-toggle').click();
    await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(reading.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(reading.locator('.theme-toggle')).toHaveAttribute('aria-label', 'Switch to light theme');

    // Forgetting the choice (site data cleared) falls back to the OS setting.
    await other.evaluate(() => localStorage.removeItem('theme'));
    await expect(reading.locator('html')).toHaveAttribute('data-theme', 'light');
    await context.close();
  });
});

test.describe('without JavaScript', () => {
  /** Every design token declared in the stylesheet, e.g. "--bg". */
  const tokens = () => [
    ...new Set(fs.readFileSync(path.resolve('assets/css/style.css'), 'utf8').match(/--[a-z0-9-]+(?=:)/g)),
  ];
  const readTokens = (page, names) =>
    page.evaluate((list) => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries([...list.map((name) => [name, style.getPropertyValue(name).trim()]), ['color-scheme', style.colorScheme]]);
    }, names);

  test('the page follows the OS theme, with the same colours as the scripted light theme', async ({ browser }) => {
    const scripted = await browser.newContext({ colorScheme: 'light' });
    const withJs = await scripted.newPage();
    await withJs.goto(LONG_POST);
    await expect(withJs.locator('html')).toHaveAttribute('data-theme', 'light');
    const expected = await readTokens(withJs, tokens());
    expect(expected['--bg']).toBe('#fbfcfe');
    await scripted.close();

    const plain = await browser.newContext({ colorScheme: 'light', javaScriptEnabled: false });
    const noJs = await plain.newPage();
    await noJs.goto(LONG_POST);
    expect(await readTokens(noJs, tokens())).toEqual(expected);
    await plain.close();

    const dark = await browser.newContext({ colorScheme: 'dark', javaScriptEnabled: false });
    const noJsDark = await dark.newPage();
    await noJsDark.goto(LONG_POST);
    expect((await readTokens(noJsDark, ['--bg']))['--bg']).toBe('#0b0f16');
    await dark.close();
  });

  test('controls that need JavaScript are not shown', async ({ browser }) => {
    const plain = await browser.newContext({ javaScriptEnabled: false });
    const page = await plain.newPage();
    await page.goto(LONG_POST);
    await expect(page.locator('.codeblock').first()).toBeVisible();
    await expect(page.locator('.theme-toggle')).toBeHidden();
    await expect(page.locator('.codeblock__copy').first()).toBeHidden();
    // The rest of the page does not depend on scripts.
    await expect(page.locator('.nav__link').first()).toBeVisible();
    await page.locator('.toc summary').click();
    await expect(page.locator('.toc nav a').first()).toBeVisible();
    await plain.close();

    const scripted = await browser.newContext();
    const withJs = await scripted.newPage();
    await withJs.goto(LONG_POST);
    await expect(withJs.locator('.theme-toggle')).toBeVisible();
    await expect(withJs.locator('.codeblock__copy').first()).toBeVisible();
    await scripted.close();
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
    // Every navigation landmark on the page needs its own name.
    await expect(page.getByRole('navigation', { name: 'On this page' })).toBeVisible();
    const names = await page.locator('nav').evaluateAll((navs) => navs.map((n) => n.getAttribute('aria-label')));
    expect(names.every(Boolean)).toBe(true);
    expect(new Set(names).size).toBe(names.length);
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

  test('wide inline diagrams can be scrolled from the keyboard', async ({ page }) => {
    await page.goto('/posts/daily-ttnn-perf-monitoring/');
    const figures = page.locator('figure.flow');
    expect(await figures.count()).toBeGreaterThan(0);
    for (const figure of await figures.all()) {
      await expect(figure).toHaveAttribute('tabindex', '0');
    }
  });

  test('links are not followed by a stray space before punctuation', () => {
    // The link render hook used to end in a newline, which the browser showed
    // as a space: "ESPHome , reporting to".
    for (const url of postUrls()) {
      const html = read(path.join(url, 'index.html'));
      const stray = html.match(/<\/a>\s[,.;:!?)]/g) || [];
      expect(stray, `${url} has whitespace between a link and punctuation`).toEqual([]);
    }
  });

  test('a same-day sequel is ordered after the post it follows', async ({ page }) => {
    // Both printer posts are dated the same day; without a time of day Hugo
    // falls back to title order and listed part one as the newer post.
    const first = '/posts/ble-printer-on-the-edge/';
    const sequel = '/posts/thermal-printer-measure-dont-infer/';
    await page.goto('/');
    const order = await page.locator('a.card').evaluateAll((cards) => cards.map((a) => a.getAttribute('href')));
    expect(order.indexOf(sequel)).toBeGreaterThanOrEqual(0);
    expect(order.indexOf(sequel)).toBeLessThan(order.indexOf(first));

    await page.goto(sequel);
    await expect(page.locator('.pager__item--next')).toHaveAttribute('href', first);
    await expect(page.locator('.article__meta time').first()).toHaveText('August 12, 2026');
  });

  test('an edited post shows its updated date', async ({ page }) => {
    await page.goto('/posts/daily-ttnn-perf-monitoring/');
    await expect(page.locator('.article__meta')).toContainText(/Updated [A-Z][a-z]+ \d{1,2}, \d{4}/);
    const stamp = await page.locator('.article__meta time').last().getAttribute('datetime');
    const published = await page.locator('.article__meta time').first().getAttribute('datetime');
    expect(stamp > published).toBe(true);
  });
});

test.describe('forced colours (high contrast)', () => {
  test('the external-link arrow is still painted', async ({ browser }) => {
    const context = await browser.newContext({ forcedColors: 'active' });
    const page = await context.newPage();
    await page.goto(LONG_POST);
    const link = page.locator('.prose a[data-external]').first();
    const colours = await link.evaluate((a) => ({
      arrow: getComputedStyle(a, '::after').backgroundColor,
      text: getComputedStyle(a).color,
      page: getComputedStyle(document.body).backgroundColor,
    }));
    // The arrow is a masked background: if it takes the page colour, it is invisible.
    expect(colours.arrow).not.toBe(colours.page);
    expect(colours.arrow).toBe(colours.text);
    await context.close();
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

test.describe('internal links', () => {
  test('every internal link and #fragment points at something that exists', async ({ page }) => {
    const pages = ['/', '/posts/', '/about/', '/404.html', ...postUrls()];
    const ids = {}; // pathname -> ids present on that page
    const links = []; // { from, pathname, hash }
    for (const url of pages) {
      await page.goto(url);
      const found = await page.evaluate(() => ({
        ids: [...document.querySelectorAll('[id]')].map((el) => el.id),
        links: [...document.querySelectorAll('a[href]')]
          .map((a) => new URL(a.getAttribute('href'), location.href))
          .filter((u) => u.origin === location.origin)
          .map((u) => ({ pathname: u.pathname, hash: decodeURIComponent(u.hash.slice(1)) })),
      }));
      // Key by where we ended up: the local server redirects /404.html to /404.
      ids[new URL(page.url()).pathname] = found.ids;
      for (const link of found.links) links.push({ from: url, ...link });
    }

    const broken = [];
    for (const { from, pathname, hash } of links) {
      const candidates = pathname.endsWith('/') ? [`${pathname}index.html`] : [pathname, `${pathname}.html`];
      const exists = candidates.some((rel) => fs.existsSync(path.join(PUBLIC, rel)));
      if (!exists) broken.push(`${from} -> ${pathname} (no such page)`);
      else if (hash && ids[pathname] && !ids[pathname].includes(hash)) broken.push(`${from} -> ${pathname}#${hash} (no such id)`);
    }
    expect(links.length).toBeGreaterThan(50);
    expect(broken, broken.join('\n')).toEqual([]);
  });
});

test.describe('heading outline', () => {
  test('every page has exactly one h1 and never skips a level', async ({ page }) => {
    for (const url of ['/', '/posts/', '/about/', '/404.html', ...postUrls()]) {
      await page.goto(url);
      const levels = await page
        .locator('h1, h2, h3, h4, h5, h6')
        .evaluateAll((els) => els.map((el) => Number(el.tagName[1])));
      expect(levels.filter((l) => l === 1), `${url} should have one <h1>`).toHaveLength(1);
      expect(levels[0], `${url} should start with its <h1>`).toBe(1);
      for (let i = 1; i < levels.length; i++) {
        expect(levels[i] - levels[i - 1], `${url} jumps from h${levels[i - 1]} to h${levels[i]}`).toBeLessThanOrEqual(1);
      }
    }
  });

  test('the posts list is titled by its h1 and lines up with the cards', async ({ page }) => {
    await page.goto('/posts/');
    const heading = page.getByRole('heading', { level: 1 });
    await expect(heading).toHaveText('Posts');
    const headingBox = await heading.boundingBox();
    const cardBox = await page.locator('.card').first().boundingBox();
    expect(Math.abs(headingBox.x - cardBox.x)).toBeLessThanOrEqual(1);
  });
});

test.describe('print', () => {
  // Relative luminance of a computed `rgb(...)` colour (0 = black, 1 = white).
  const luminance = (rgb) => {
    const [r, g, b] = rgb
      .slice(rgb.indexOf('(') + 1)
      .split(',')
      .map((v) => parseFloat(v) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };

  for (const theme of ['dark', 'light']) {
    test(`text stays dark on white paper when printing from the ${theme} theme`, async ({ page }) => {
      await page.emulateMedia({ media: 'print', colorScheme: theme });
      await page.goto(LONG_POST);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('.site-header')).toBeHidden();
      for (const selector of ['.article__title', '.article__meta', '.prose p', '.prose h2', '.prose strong', '.prose a', '.prose th']) {
        const color = await page.locator(selector).first().evaluate((el) => getComputedStyle(el).color);
        // < 0.18 luminance is >= 4.5:1 contrast against white.
        expect(luminance(color), `${selector} prints as ${color}`).toBeLessThan(0.18);
      }
    });
  }
});

test.describe('mobile layout', () => {
  // 320px is the narrowest screen still in use and what a 1280px desktop
  // window becomes at 400% zoom (WCAG 1.4.10 Reflow); 360px is a common phone.
  for (const width of [320, 360]) {
    test(`no page scrolls sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      for (const url of ['/', '/posts/', '/about/', '/no-such-page', ...postUrls()]) {
        await page.goto(url);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${url} overflows horizontally by ${overflow}px`).toBeLessThanOrEqual(0);
      }
    });
  }

  test('wrapped meta rows do not leave a separator dangling', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    // This post has an "Updated" date, so its meta row wraps onto three lines.
    await page.goto('/posts/daily-ttnn-perf-monitoring/');
    for (const selector of ['.article__meta', '.site-footer__meta']) {
      const row = await page.locator(selector).evaluate((el) => {
        const box = el.getBoundingClientRect();
        const items = [...el.children].map((child) => ({
          left: child.getBoundingClientRect().left,
          top: child.getBoundingClientRect().top,
          sep: parseFloat(getComputedStyle(child, '::before').width),
        }));
        // What is actually painted: the row minus its clipped left edge.
        const clip = getComputedStyle(el).clipPath.match(/inset\(0px 0px 0px ([\d.]+)px\)/);
        return {
          left: box.left,
          visibleLeft: box.left + (clip ? parseFloat(clip[1]) : 0),
          parentLeft: el.parentElement.getBoundingClientRect().left + parseFloat(getComputedStyle(el.parentElement).paddingLeft),
          items,
          strayDots: el.querySelectorAll('.dot').length,
        };
      });
      expect(row.strayDots, `${selector} still has separator elements that can wrap`).toBe(0);
      const lines = new Set(row.items.map((item) => Math.round(item.top)));
      expect(lines.size, `${selector} should wrap at this width`).toBeGreaterThan(1);
      // The visible part of the row starts where the surrounding text starts.
      expect(Math.abs(row.visibleLeft - row.parentLeft), `${selector} is not aligned`).toBeLessThan(1);
      for (const item of row.items.filter((item) => Math.abs(item.left - row.left) < 1)) {
        // An item at the start of a line: its separator sits wholly inside
        // the clipped strip, so only items that follow another show a dot.
        expect(item.left + item.sep, `${selector} shows a separator at the start of a line`).toBeLessThanOrEqual(row.visibleLeft + 0.5);
      }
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

  test('RSS feed carries the full text of recent posts, cleaned up for feed readers', async ({ page }) => {
    await page.goto('/');
    const feed = await page.evaluate(async () => {
      const xml = new DOMParser().parseFromString(await (await fetch('/index.xml')).text(), 'application/xml');
      const NS = 'http://purl.org/rss/1.0/modules/content/';
      const items = [...xml.querySelectorAll('item')].map((item) => {
        const encoded = item.getElementsByTagNameNS(NS, 'encoded')[0];
        const doc = encoded ? new DOMParser().parseFromString(encoded.textContent, 'text/html') : null;
        return {
          link: item.querySelector('link').textContent,
          hasDescription: item.querySelector('description').textContent.length > 0,
          full: Boolean(doc),
          words: doc ? doc.body.textContent.split(/\s+/).length : 0,
          // Things that only work with the site's own CSS and JS.
          siteOnly: doc ? doc.querySelectorAll('button, svg, .codeblock__bar, .heading-anchor').length : 0,
          codeBlocks: doc ? doc.querySelectorAll('pre code').length : 0,
          urls: doc ? [...doc.querySelectorAll('[href], [src]')].map((el) => el.getAttribute('href') ?? el.getAttribute('src')) : [],
        };
      });
      return { wellFormed: !xml.querySelector('parsererror'), items };
    });
    expect(feed.wellFormed, 'index.xml is not well-formed XML').toBe(true);

    const full = feed.items.filter((item) => item.full);
    expect(full.length).toBe(Math.min(10, postUrls().length));
    // The full-text items are the newest ones, and every item keeps its summary.
    expect(feed.items.slice(0, full.length).every((item) => item.full)).toBe(true);
    expect(feed.items.every((item) => item.hasDescription)).toBe(true);
    expect(full.reduce((n, item) => n + item.codeBlocks, 0)).toBeGreaterThan(0);
    for (const item of full) {
      expect(item.words, `${item.link} has no real content in the feed`).toBeGreaterThan(200);
      expect(item.siteOnly, `${item.link} ships site-only markup to feed readers`).toBe(0);
      // A reader has no base URL to resolve "/posts/x/" or "#section" against.
      const relative = item.urls.filter((url) => !/^(https?:|mailto:)/.test(url));
      expect(relative, `${item.link} has links a feed reader cannot resolve`).toEqual([]);
    }
  });

  test('sitemap has no empty taxonomy pages; robots.txt points at it', () => {
    const sitemap = read('sitemap.xml');
    expect(sitemap).toContain('/about/');
    expect(sitemap).not.toContain('/tags/');
    expect(sitemap).not.toContain('/categories/');
    expect(fs.existsSync(path.join(PUBLIC, 'tags'))).toBe(false);
    expect(read('robots.txt')).toMatch(/^Sitemap: https:\/\/.+\/sitemap\.xml$/m);
  });

  test('unknown URLs are answered with the 404 page', async ({ request }) => {
    // Locally: `serve` falls back to /404.html, like the deployed site should.
    const response = await request.get('/definitely/not-a-page/');
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('This node is offline');

    // Deployed: Workers static assets only does that when asked to. Without
    // this setting a missing page is an empty response.
    const config = fs
      .readFileSync('wrangler.jsonc', 'utf8')
      .split('\n')
      .filter((line) => !line.trim().startsWith('//'))
      .join('\n');
    expect(JSON.parse(config).assets.not_found_handling).toBe('404-page');
    expect(fs.existsSync(path.join(PUBLIC, '404.html'))).toBe(true);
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
