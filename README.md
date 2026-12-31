# blog.aswincloud.com

Personal homelab / home-automation blog. Static site built with [Hugo](https://gohugo.io).

Custom theme (no external Hugo theme): a Swiss-modernist editorial layout —
Inter + JetBrains Mono, a slate palette with a terminal-green accent, light/dark
modes (follows the OS, remembers your choice), terminal-framed code blocks with
copy buttons, heading anchors, and a reading-progress bar. Layouts live in
`layouts/`; styles/JS in `assets/` (bundled + fingerprinted via Hugo Pipes).

## Local preview
Requires the **Hugo _extended_** binary. Match the deployed version — it's pinned
in `.hugo-version` (currently `0.163.3`):
```
hugo server -D
```
No Hugo installed? Grab the pinned extended build (Linux x86-64) without sudo:
```
VER=$(cat .hugo-version)
mkdir -p ~/bin   # ensure it exists and is on your PATH
curl -fsSL "https://github.com/gohugoio/hugo/releases/download/v${VER}/hugo_extended_${VER}_linux-amd64.tar.gz" \
  | tar -xz -C ~/bin hugo
```

Bumping Hugo: change `.hugo-version` **and** `.hugo-sha256` together (CI verifies the
download against it; take the `linux-amd64.deb` line from the release's
`hugo_<version>_checksums.txt`), plus `HUGO_VERSION` in Cloudflare.

## Deploy
Hosted on **Cloudflare Pages** — every push to `main` auto-builds and publishes to https://blog.aswincloud.com.

Build settings (set in Cloudflare Pages):
- Framework preset: **Hugo**
- Build command: `hugo --gc --minify`
- Build output directory: `public`
- Environment variable: `HUGO_VERSION = 0.163.3`

`wrangler.jsonc` describes the same output for Cloudflare's static-asset hosting;
its `not_found_handling: "404-page"` makes unknown URLs return Hugo's styled
`404.html` (with a 404 status) rather than an empty response.

## Response headers
`static/_headers` is copied to the build root and applied by Cloudflare: clickjacking
/ `<base>` / plugin protections, a referrer policy, a locked-down permissions policy,
and one-year immutable caching for the fingerprinted `/css/*`, `/js/*` and `/fonts/*` files.
Fonts are self-hosted from `assets/fonts/` (OFL-1.1), so pages make no third-party requests.
It intentionally does **not** restrict `script-src`/`style-src` (inline theme snippet,
syntax-highlight styles, Cloudflare's edge-injected scripts). The e2e
suite replays the shipped policy against the built site.

## RSS
`/index.xml` (template: `layouts/_default/rss.xml`) lists every post. The 10 newest
carry their full text, tidied for feed readers (no copy buttons, absolute links,
inline SVG diagrams replaced by their description); older items have the description only.

## Tests
```
hugo --minify --gc      # tests run against ./public
npm ci
npx playwright install chromium
npm run test:e2e
```

## Writing a post
Add a markdown file under `content/posts/`, e.g. `content/posts/my-post.md`, with front matter:
```
---
title: "..."
date: 2026-07-04
description: "..."
slug: "my-post"
---
```
Optional front matter: `lastmod: 2026-07-10` (shows an "Updated" date), `toc: false`
(hide the "On this page" box that posts with 4+ headings get), and
`image: "/some.png"` (social-preview image; defaults to the site icon).

## Secret scanning (pre-commit)

A pre-commit hook blocks commits that look like they contain secrets (GitHub,
Telegram, Slack, npm, Tailscale, Google and LLM API tokens, JWTs such as Home
Assistant long-lived tokens, webhook URLs, private IPs, `password:` lines,
private keys) plus any exact strings you list in a gitignored `.secrets-denylist`.

The token shapes are checked against the lines a commit **adds**, so a post that
already contains a harmless match (a code sample with `token = ...`) stays
editable. The denylist is checked against the whole of every staged file.

**Activate after cloning (once):**
```
./setup-hooks.sh
```
This sets `core.hooksPath=.githooks` and makes the hook executable.

Bypass a false positive (rare, review first): `git commit --no-verify`.

