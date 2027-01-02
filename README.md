# RootToken — CSS Variable & Role Extractor

**Live demo:** https://superlaja50.github.io/roottoken/

RootToken reads your real `:root` CSS custom properties and keeps what flat `getComputedStyle` extractors throw away:

- **Original variable names** — `--color-brand` stays `--color-brand`, not `color-17`
- **Scopes** — `:root`, `[data-theme="dark"]`, `.dark`, and `@media (prefers-color-scheme: dark)` stay separate
- **Role Collision Map** — infers `text` / `background` / `border` / `accent` / `icon` / `status` roles from token names *and* real `var(--x)` usages, then flags color values doing several jobs at once
- **Token classification** — colors, typography, spacing, radius, shadows, motion, z-layers
- **Exports** — CSS Custom Properties, Tailwind CSS v4 `@theme { … }`, W3C Design Tokens (DTCG) JSON with roles/scopes in `$extensions`
- **Two-snapshot diff** — added / removed / changed tokens
- **100% local** — no server, no upload, no account, no tracking, no external requests

## What's in this repo

| Path | What it is |
| --- | --- |
| `index.html`, `assets/` | GitHub Pages live demo (dark/light, responsive, 3 built-in sample design systems) |
| `assets/core.js` | Shared pure-JS core: CSS scanner, analyzer, exporters, diff (browser + Node) |
| `assets/collect.js` | Page collector shared by bookmarklet, live scan and extension (reads stylesheets + computed `:root` props) |
| `bookmarklet/overlay.js` | Bookmarklet overlay source (bundled with core + collect) |
| `assets/bookmarklet-data.js` | Generated drag-to-install `javascript:` URI (built by `scripts/build.mjs`) |
| `extension/` | Chrome MV3 extension source (`activeTab` + `scripting` only, no host permissions, no network) |
| `dist/roottoken-mv3.zip` | Ready-to-load extension package (Chrome → `chrome://extensions` → Load unpacked after unzip) |
| `tests/` | Node unit tests for the core + Playwright E2E for local and live URL |
| `scripts/` | `build.mjs` (bookmarklet bundle + extension sync) and `make_package.py` (icons + zip) |
| `evidence/` | Screenshots from the Playwright E2E run against the live GitHub Pages URL |

## Build & test

```bash
# 1. bundle core + collect + overlay into the bookmarklet URI, sync extension/core.js
node scripts/build.mjs

# 2. icons + MV3 zip + package checks
python3 scripts/make_package.py

# 3. core unit tests (38 tests, node:test)
node --test tests/core.test.js

# 4. Playwright E2E — local server + the deployed GitHub Pages URL, writes evidence/*.png
python3 tests/e2e.py
```

## Bookmarklet

Drag the **RootToken** button in the Bookmarklet section of the live site to your bookmarks bar (or copy the code from the “Strict CSP?” details block and paste it in DevTools console). On strict-CSP sites that block `javascript:` URLs, use the DevTools-console fallback.

What the overlay does on any page: reads same-origin stylesheets + computed `:root` custom properties, shows token count / scope count / role collisions / token list, and copies CSS Variables, Tailwind v4 `@theme` or Design Tokens JSON. Cross-origin stylesheets (CORS) are skipped, counted and reported; computed styles fill the gap.

## Chrome MV3 extension

1. Download `dist/roottoken-mv3.zip` from the live site (or build it).
2. Unzip it, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**.
3. Pin **RootToken** and click it on any page.

Permissions: `activeTab`, `scripting`. Nothing else. No background worker, no remote code, no network requests.
Chrome Web Store listing is not published yet (requires a one-time $5 developer registration).

## Pricing

- **Free** — everything above, $0, no account.
- **Pro ($12 one-time, no subscription)** — a separate offline HTML file sold on Payhip: https://payhip.com/b/dL1xN — unlimited local scan history, multi-snapshot comparison (2, 3, 4+ columns), a one-click team export bundle (DTCG JSON, CSS variables, Tailwind v4 `@theme`, CSV + audit report), workspace export/import, priority email support. The Pro pack's own source is not in this repository; the free core here (MIT) is inlined into the Pro file.

## License

MIT
