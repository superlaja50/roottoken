#!/usr/bin/env python3
"""RootToken end-to-end verification with real headless Chromium (Playwright).

Covers, against BOTH the local build and the deployed GitHub Pages URL:
  - HTTP 200, console errors 0, page errors 0, failed requests 0, external requests 0
  - desktop 1280x800 and mobile 390x844: no horizontal overflow
  - preset switching, tabs, role collisions, token filter
  - CSS Variables / Tailwind v4 @theme / Design Tokens JSON export (copy + download)
  - live page scan (own stylesheets + computed fallback) and CORS-blocked sheet handling (local)
  - two-snapshot diff
  - bookmarklet: real anchor click on a third-party-style page opens the overlay,
    stats/collisions render, copy works, Esc closes, reopening works, CORS note (local)
  - strict CSP page: bookmarklet is blocked by the browser cleanly; DevTools fallback exists
  - MV3 zip package structure + manifest permissions + icon dimensions
  - live evidence screenshots: evidence/desktop-live.png, mobile-live.png, bookmarklet-overlay.png

Run: python3 tests/e2e.py            (full local + live run)
     python3 tests/e2e.py --local    (skip the live URL checks)
"""
import json
import os
import socket
import struct
import sys
import threading
import http.server
import urllib.parse
import zipfile
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
EVIDENCE = ROOT / "evidence"
LIVE_URL = "https://superlaja50.github.io/roottoken/"
PACKAGE_ZIP = ROOT / "dist" / "roottoken-mv3.zip"

results = []
RUN_LIVE = "--local" not in sys.argv


def check(name, cond, detail=""):
    ok = bool(cond)
    results.append({"name": name, "ok": ok, "detail": str(detail)[:300]})
    print(("  PASS  " if ok else "  FAIL  ") + name + ((" — " + str(detail)[:220]) if (detail and not ok) else ""))
    return ok


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def make_handler(root, csp_body=None):
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(root), **kwargs)

        def log_message(self, *args):
            pass

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/cross.css":
                data = (ROOT / "tests" / "cross-origin.css").read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/css")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if path == "/tests/csp.html" and csp_body is not None:
                data = csp_body
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            super().do_GET()

    return Handler


def start_server(handler_cls, port):
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler_cls)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def attach(page, errors, bad, reqs):
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("response", lambda r: bad.append(f"{r.status} {r.url}") if r.status >= 400 else None)
    page.on("request", lambda r: reqs.append(r.url))


def external(reqs, base):
    out = []
    for u in reqs:
        if u.startswith(base) or u.startswith("data:") or u.startswith("blob:"):
            continue
        if u.startswith("https://superlaja50.github.io/roottoken/"):
            continue
        out.append(u)
    return out


def txt(page, sel):
    return page.locator(sel).inner_text().strip()


def read_clip(page):
    try:
        return page.evaluate("async () => await navigator.clipboard.readText()")
    except Exception as e:  # pragma: no cover
        return "<<clipboard error: %s>>" % e


def png_dims(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    w, h = struct.unpack(">II", data[16:24])
    return w, h


# --------------------------------------------------------------------------- #
# Package checks (MV3 zip + bookmarklet artifact)
# --------------------------------------------------------------------------- #

def package_checks():
    print("\n[package: dist/roottoken-mv3.zip]")
    check("zip exists", PACKAGE_ZIP.exists(), str(PACKAGE_ZIP))
    if not PACKAGE_ZIP.exists():
        return
    check("zip size > 20KB", PACKAGE_ZIP.stat().st_size > 20000, PACKAGE_ZIP.stat().st_size)
    with zipfile.ZipFile(PACKAGE_ZIP) as zf:
        names = sorted(zf.namelist())
        check("zip entry count == 9", len(names) == 9, names)
        for required in ["manifest.json", "popup.html", "popup.js", "core.js", "collect.js", "collector.js",
                         "icons/icon16.png", "icons/icon48.png", "icons/icon128.png"]:
            check(f"zip has {required}", required in names)
        manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        check("manifest_version == 3", manifest.get("manifest_version") == 3, manifest.get("manifest_version"))
        check("permissions == [activeTab, scripting]", sorted(manifest.get("permissions", [])) == ["activeTab", "scripting"], manifest.get("permissions"))
        check("no host_permissions", "host_permissions" not in manifest)
        check("no background worker", "background" not in manifest)
        check("no content_scripts", "content_scripts" not in manifest)
        check("popup declared", manifest.get("action", {}).get("default_popup") == "popup.html")
        check("extension name", manifest.get("name", "").startswith("RootToken"))
        for size in (16, 48, 128):
            data = zf.read(f"icons/icon{size}.png")
            check(f"icon{size}.png is {size}x{size} PNG", png_dims(data) == (size, size), png_dims(data))
        # no remote code / network calls in scripts
        for entry in ["popup.js", "core.js", "collect.js", "collector.js", "popup.html"]:
            src = zf.read(entry).decode("utf-8")
            bad_urls = [tok for tok in ["fetch(", "XMLHttpRequest", "sendBeacon", "https://", "http://"] if tok in src]
            if entry == "popup.html":
                # only the homepage anchor is allowed
                bad_urls = [t for t in bad_urls if t != "https://"] + (["anchor"] if src.count("https://") != 1 else [])
                bad_urls = [b for b in bad_urls if b in ("fetch(", "XMLHttpRequest", "sendBeacon", "http://", "anchor")]
            check(f"{entry}: no network/remote code", not bad_urls, bad_urls)
    print("  zip size:", PACKAGE_ZIP.stat().st_size, "bytes;", len(names), "files")


# --------------------------------------------------------------------------- #
# Demo page suite (local + live)
# --------------------------------------------------------------------------- #

def demo_suite(browser, base, label, local=True, cross_url=None, shot_dir=None):
    print(f"\n[demo page: {label} — {base}]")
    origin = base.rstrip("/")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
    try:
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=origin)
    except Exception:
        pass
    page = ctx.new_page()
    errors, bad, reqs = [], [], []
    attach(page, errors, bad, reqs)

    resp = page.goto(base, wait_until="load")
    check(f"{label}: HTTP 200", resp is not None and resp.status == 200, resp.status if resp else None)
    page.wait_for_selector("#token-list .token-row")
    page.wait_for_timeout(200)

    check(f"{label}: title", "RootToken" in page.title() and "CSS Variable" in page.title(), page.title())
    meta_desc = page.locator('meta[name="description"]').get_attribute("content") or ""
    check(f"{label}: meta description", len(meta_desc) > 80, len(meta_desc))
    check(f"{label}: canonical", page.locator('link[rel="canonical"]').get_attribute("href") == LIVE_URL)
    check(f"{label}: default dark theme", page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark")

    # ---- default SaaS preset ----
    check(f"{label}: default tokens 56", txt(page, "#stat-tokens") == "56", txt(page, "#stat-tokens"))
    check(f"{label}: default collisions 4", txt(page, "#stat-collisions") == "4", txt(page, "#stat-collisions"))
    check(f"{label}: default scopes 3", txt(page, "#stat-scopes") == "3", txt(page, "#stat-scopes"))
    check(f"{label}: 56 token rows", page.locator(".token-row").count() == 56, page.locator(".token-row").count())
    check(f"{label}: first token keeps name", page.locator(".token-row").first.get_attribute("data-token") == "--color-brand")
    check(f"{label}: collision badge 4", txt(page, "#collision-badge") == "4", txt(page, "#collision-badge"))
    check(f"{label}: collision rows highlighted", page.locator(".token-row.is-collision").count() >= 3, page.locator(".token-row.is-collision").count())
    first_row_text = page.locator(".token-row").first.inner_text()
    check(f"{label}: token row shows value + role + scope", "#3b82f6" in first_row_text and "accent" in first_row_text and ":root" in first_row_text, first_row_text)

    ov = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    check(f"{label}: desktop 1280 overflow 0", ov <= 0, ov)

    # ---- token filter ----
    page.fill("#token-filter", "brand")
    page.wait_for_timeout(120)
    check(f"{label}: filter 'brand' → 4 rows (brand + hover across 3 scopes)", page.locator(".token-row").count() == 4, page.locator(".token-row").count())
    check(f"{label}: filter count note", "4 of 56" in txt(page, "#token-count"), txt(page, "#token-count"))
    page.fill("#token-filter", "")
    page.wait_for_timeout(100)
    check(f"{label}: filter cleared → 56 rows", page.locator(".token-row").count() == 56)

    # ---- preset switch: Editorial ----
    page.click("#preset-editorial")
    page.wait_for_timeout(150)
    check(f"{label}: editorial tokens 40", txt(page, "#stat-tokens") == "40", txt(page, "#stat-tokens"))
    check(f"{label}: editorial collisions 4", txt(page, "#stat-collisions") == "4", txt(page, "#stat-collisions"))
    check(f"{label}: editorial scopes 2", txt(page, "#stat-scopes") == "2", txt(page, "#stat-scopes"))
    check(f"{label}: editorial chip active", "is-active" in (page.locator("#preset-editorial").get_attribute("class") or ""))
    check(f"{label}: textarea holds preset CSS", "--ink: #1c1917;" in page.input_value("#css-input"))
    check(f"{label}: editorial note names sample", "Editorial Blog" in txt(page, "#scan-note"), txt(page, "#scan-note"))
    ov = page.evaluate("document.documentElement.scrollWidth - window.innerWidth")
    check(f"{label}: desktop overflow 0 after preset", ov <= 0, ov)

    # ---- collisions tab ----
    page.click("#rtab-collisions")
    page.wait_for_timeout(120)
    check(f"{label}: collisions pane visible", page.locator("#rpane-collisions").is_visible())
    cards = page.locator(".collision-card")
    check(f"{label}: 4 collision cards", cards.count() == 4, cards.count())
    colors = sorted(cards.evaluate_all("els => els.map(e => e.getAttribute('data-color'))"))
    check(f"{label}: amber #b45309 collision present", "#b45309" in colors, colors)
    amber = page.locator('.collision-card[data-color="#b45309"]')
    amber_txt = amber.inner_text()
    check(f"{label}: #b45309 spans accent/border/text", all(r in amber_txt for r in ["accent", "border", "text"]), amber_txt[:120])
    check(f"{label}: collision lists original names", "--link-underline" in amber_txt and "--border-quote" in amber_txt and "--color-accent" in amber_txt, amber_txt[:160])

    # ---- export: CSS variables ----
    page.click("#rtab-export")
    page.wait_for_timeout(120)
    check(f"{label}: export pane visible", page.locator("#rpane-export").is_visible())
    css_out = txt(page, "#export-output")
    check(f"{label}: css export has :root block", ":root {" in css_out and "--ink: #1c1917;" in css_out)
    check(f"{label}: css export keeps dark scope", '[data-theme="dark"] {' in css_out and "--ink: #f5f1ea;" in css_out, css_out[-200:])
    check(f"{label}: css export keeps names", "--color-accent: #b45309;" in css_out and "--space-4: 1rem;" in css_out)

    page.click("#btn-copy-export")
    page.wait_for_timeout(350)
    clip = read_clip(page)
    check(f"{label}: copy CSS vars → clipboard", clip.strip() == css_out.strip() and "--ink: #1c1917;" in clip, clip[:80])
    check(f"{label}: copy status text", "Copied" in txt(page, "#copy-status"), txt(page, "#copy-status"))

    with page.expect_download() as dl_info:
        page.click("#btn-download-export")
    dl = dl_info.value
    dl_path = dl.path()
    dl_text = Path(dl_path).read_text(encoding="utf-8") if dl_path else ""
    check(f"{label}: download filenames roottoken-variables.css", dl.suggested_filename == "roottoken-variables.css", dl.suggested_filename)
    check(f"{label}: downloaded CSS content matches", ":root {" in dl_text and "--ink: #1c1917;" in dl_text, dl_text[:80])

    # ---- export: Tailwind v4 ----
    page.click("#export-tailwind")
    page.wait_for_timeout(120)
    tw_out = txt(page, "#export-output")
    theme_block = tw_out[tw_out.find("@theme {"):tw_out.find("Scoped overrides")] if "Scoped overrides" in tw_out else tw_out
    check(f"{label}: tailwind export has @theme", "@theme {" in tw_out)
    check(f"{label}: tailwind maps color namespace", "--color-color-accent: #b45309;" in theme_block or "--color-link-underline: #b45309;" in theme_block, theme_block[:200])
    check(f"{label}: tailwind maps spacing namespace", "--spacing-4: 1rem;" in theme_block, theme_block[:200])
    check(f"{label}: tailwind keeps dark override outside @theme", '[data-theme="dark"] {' in tw_out and "--color-accent: #f59e0b;" in tw_out and "--color-ink: #f5f1ea;" in tw_out and "#f59e0b" not in theme_block, tw_out[-200:])
    page.click("#btn-copy-export")
    page.wait_for_timeout(350)
    check(f"{label}: copy @theme → clipboard", read_clip(page).strip() == tw_out.strip() and "@theme {" in read_clip(page))

    # ---- export: Design Tokens JSON ----
    page.click("#export-json")
    page.wait_for_timeout(120)
    js_out = txt(page, "#export-output")
    dt = json.loads(js_out)
    check(f"{label}: json parses + has $description", isinstance(dt.get("$description"), str))
    accent_tok = dt.get("color", {}).get("color-accent") or dt.get("color", {}).get("accent")
    check(f"{label}: json color token $type/$value", bool(accent_tok) and accent_tok.get("$type") == "color" and accent_tok.get("$value") == "#b45309", accent_tok)
    rte = accent_tok.get("$extensions", {}).get("com.roottoken", {}) if accent_tok else {}
    check(f"{label}: json keeps CSS variable name", rte.get("cssVariable") == "--color-accent", rte.get("cssVariable"))
    check(f"{label}: json marks role collision", rte.get("roleCollision") is True and "accent" in rte.get("roles", []) and "--border-quote" in rte.get("sharedColorWith", []), (rte.get("roles"), rte.get("sharedColorWith")))
    dt_accent_other = dt.get("color", {}).get("border-quote", {})
    check(f"{label}: json keeps per-token roles for shared colour", dt_accent_other.get("$extensions", {}).get("com.roottoken", {}).get("roles") == ["border"], dt_accent_other.get("$extensions", {}).get("com.roottoken", {}).get("roles"))
    ext_root = dt.get("$extensions", {}).get("com.roottoken", {})
    check(f"{label}: json roleCollisions list", len(ext_root.get("roleCollisions", [])) >= 1, len(ext_root.get("roleCollisions", [])))
    check(f"{label}: json scopedTokens has dark theme", '[data-theme="dark"]' in ext_root.get("scopedTokens", {}), list(ext_root.get("scopedTokens", {}).keys())[:4])
    with page.expect_download() as dl_info2:
        page.click("#btn-download-export")
    check(f"{label}: json download filename", dl_info2.value.suggested_filename == "roottoken-design-tokens.json", dl_info2.value.suggested_filename)

    # ---- back to SaaS preset ----
    page.click("#preset-saas")
    page.wait_for_timeout(150)
    check(f"{label}: saas restored 56/4/3", (txt(page, "#stat-tokens"), txt(page, "#stat-collisions"), txt(page, "#stat-scopes")) == ("56", "4", "3"),
          (txt(page, "#stat-tokens"), txt(page, "#stat-collisions"), txt(page, "#stat-scopes")))
    saas_cards = page.locator('.collision-card[data-color="#3b82f6"]')
    page.click("#rtab-collisions")
    page.wait_for_timeout(100)
    check(f"{label}: saas #3b82f6 collision card", saas_cards.count() == 1, saas_cards.count())
    saas_txt = saas_cards.first.inner_text() if saas_cards.count() else ""
    check(f"{label}: #3b82f6 collision keeps names + roles", all(s in saas_txt for s in ["--color-brand", "--border-focus", "--text-link", "border", "text"]), saas_txt[:160])

    # ---- live scan of this page ----
    page.click("#rtab-tokens")
    page.click("#btn-scan-page")
    page.wait_for_timeout(250)
    note = txt(page, "#scan-note")
    check(f"{label}: live scan note mentions readable stylesheet", "Scanned 1 readable stylesheet" in note and "computed custom properties" in note, note)
    check(f"{label}: live scan extracts own tokens (>=80)", int(txt(page, "#stat-tokens")) >= 80, txt(page, "#stat-tokens"))
    check(f"{label}: live scan finds collisions", int(txt(page, "#stat-collisions")) >= 1, txt(page, "#stat-collisions"))
    check(f"{label}: live-scan token list shows own --color-accent", page.locator('.token-row[data-token="--color-accent"]').count() >= 1)

    if local and cross_url:
        page.evaluate("""(url) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.id = 'cors-probe'; l.href = url; document.head.appendChild(l); }""", cross_url)
        page.wait_for_timeout(500)
        page.click("#btn-scan-page")
        page.wait_for_timeout(250)
        note2 = txt(page, "#scan-note")
        check(f"{label}: CORS-blocked sheet reported in note", "blocked by CORS" in note2 and "1 stylesheet" in note2, note2)
        check(f"{label}: CORS fallback still extracts tokens", int(txt(page, "#stat-tokens")) >= 80, txt(page, "#stat-tokens"))
        warn = txt(page, "#warnings")
        check(f"{label}: CORS warning listed", "CORS" in warn, warn[:120])
        page.evaluate("() => { const l = document.getElementById('cors-probe'); if (l) l.remove(); }")
        page.wait_for_timeout(150)

    # ---- compare / diff ----
    page.click("#wtab-compare")
    page.wait_for_timeout(120)
    check(f"{label}: compare pane visible", page.locator("#wpane-compare").is_visible() and page.locator("#result-diff").is_visible() and not page.locator("#result-extract").is_visible())
    page.fill("#diff-before", ":root { --a: #fff; --b: 1rem; --c: red; --same: 2px; }")
    page.fill("#diff-after", ":root { --a: #000; --b: 1rem; --d: 2rem; --same: 2px; }")
    page.click("#btn-diff")
    page.wait_for_timeout(150)
    check(f"{label}: diff added 1", txt(page, "#diff-added-count") == "1", txt(page, "#diff-added-count"))
    check(f"{label}: diff removed 1", txt(page, "#diff-removed-count") == "1", txt(page, "#diff-removed-count"))
    check(f"{label}: diff changed 1", txt(page, "#diff-changed-count") == "1", txt(page, "#diff-changed-count"))
    check(f"{label}: diff unchanged 2", txt(page, "#diff-unchanged-count") == "2", txt(page, "#diff-unchanged-count"))
    diff_rows = page.locator(".diff-row")
    check(f"{label}: 3 diff rows", diff_rows.count() == 3, diff_rows.count())
    row_html = page.locator("#diff-list").inner_text()
    check(f"{label}: diff shows before→after for --a", "--a" in row_html and "#fff → #000" in row_html, row_html[:160])
    check(f"{label}: diff shows added --d + removed --c", "--d" in row_html and "--c" in row_html)
    page.click("#btn-diff-clear")
    page.wait_for_timeout(100)
    check(f"{label}: diff clear resets counts", txt(page, "#diff-added-count") == "0" and page.locator("#diff-empty").is_visible())
    page.click("#wtab-extract")
    page.wait_for_timeout(100)
    check(f"{label}: back to extract restores result panel", page.locator("#result-extract").is_visible() and not page.locator("#result-diff").is_visible())

    # ---- theme toggle ----
    bg_dark = page.evaluate("getComputedStyle(document.body).backgroundColor")
    page.click("#theme-toggle")
    page.wait_for_timeout(150)
    bg_light = page.evaluate("getComputedStyle(document.body).backgroundColor")
    check(f"{label}: theme toggle → light", page.evaluate("document.documentElement.getAttribute('data-theme')") == "light" and bg_light != bg_dark, (bg_dark, bg_light))
    page.click("#theme-toggle")
    page.wait_for_timeout(150)
    check(f"{label}: theme toggle → dark again", page.evaluate("document.documentElement.getAttribute('data-theme')") == "dark")

    # ---- bookmarklet + extension section ----
    bm_href = page.locator("#bookmarklet-link").get_attribute("href") or ""
    bm_code = page.input_value("#bookmarklet-code")
    check(f"{label}: bookmarklet href is javascript: URI", bm_href.startswith("javascript:") and len(bm_href) > 20000, len(bm_href))
    check(f"{label}: bookmarklet code textarea decodes URI", urllib.parse.unquote(bm_href[len("javascript:"):]) == bm_code and len(bm_code) > 10000, len(bm_code))
    check(f"{label}: bookmarklet meta mentions size", "characters of JavaScript" in txt(page, "#bookmarklet-meta"), txt(page, "#bookmarklet-meta"))
    check(f"{label}: bookmarklet link draggable", page.locator("#bookmarklet-link").get_attribute("draggable") == "true")
    page.click("details summary")
    page.wait_for_timeout(100)
    page.click("#btn-copy-bookmarklet-code")
    page.wait_for_timeout(300)
    check(f"{label}: copy bookmarklet code → clipboard", read_clip(page) == bm_code, len(read_clip(page)))
    check(f"{label}: CSP fallback instructions mention DevTools", "DevTools" in page.locator("#bookmarklet details").inner_text())
    ext_href = page.locator("#extension-download").get_attribute("href") or ""
    check(f"{label}: extension download link", ext_href == "dist/roottoken-mv3.zip", ext_href)
    ext_resp = page.request.get(urllib.parse.urljoin(base, ext_href))
    check(f"{label}: extension zip served 200 + PK zip", ext_resp.status == 200 and ext_resp.body()[:2] == b"PK" and len(ext_resp.body()) > 20000,
          (ext_resp.status, len(ext_resp.body())))
    pro_cta = page.locator("#pro-cta")
    check(f"{label}: Pro CTA links to the live Payhip listing", pro_cta.get_attribute("href") == "https://payhip.com/b/dL1xN" and pro_cta.get_attribute("data-price") == "12" and "$12" in txt(page, "#pro-cta") and pro_cta.is_enabled(), (pro_cta.get_attribute("href"), txt(page, "#pro-cta")))
    check(f"{label}: only the Pro CTA points to Payhip (no fake checkout anchors)", page.locator('a[href*="payhip"]').count() == 1 and page.locator('a[href*="gumroad"], a[href*="stripe"], a[href*="lemonsqueezy"]').count() == 0)

    # ---- console / requests ----
    check(f"{label}: console errors 0", len(errors) == 0, errors[:3])
    check(f"{label}: failed responses 0", len(bad) == 0, bad[:3])
    ext_reqs = [u for u in external(reqs, base) if not (local and cross_url and u.startswith(cross_url))]
    check(f"{label}: zero external requests", len(ext_reqs) == 0, ext_reqs[:3])

    ctx.close()


# --------------------------------------------------------------------------- #
# Mobile suite
# --------------------------------------------------------------------------- #

def mobile_suite(browser, base, label, shot_path=None):
    print(f"\n[mobile 390x844: {label}]")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errors, bad, reqs = [], [], []
    attach(page, errors, bad, reqs)
    resp = page.goto(base, wait_until="load")
    check(f"{label} mobile: HTTP 200", resp.status == 200, resp.status)
    page.wait_for_selector("#token-list .token-row")
    page.wait_for_timeout(250)

    ov = page.evaluate("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth")
    check(f"{label} mobile: horizontal overflow 0", ov <= 0, ov)
    check(f"{label} mobile: hero h1 visible", page.locator("#hero-title").is_visible())
    check(f"{label} mobile: stats 56/4/3", (txt(page, "#stat-tokens"), txt(page, "#stat-collisions"), txt(page, "#stat-scopes")) == ("56", "4", "3"))
    check(f"{label} mobile: token rows rendered", page.locator(".token-row").count() == 56, page.locator(".token-row").count())

    # per-section overflow checks
    overflow_offenders = page.evaluate("""() => {
      const w = window.innerWidth; const out = [];
      document.querySelectorAll('main *, header *, footer *').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > w + 1.5 || r.left < -1.5)) {
          const cs = getComputedStyle(el);
          if (cs.position !== 'fixed' && cs.visibility !== 'hidden' && cs.display !== 'none') out.push(el.tagName + '.' + (el.className || '').toString().slice(0, 40) + ':' + Math.round(r.right - w));
        }
      });
      return out.slice(0, 8);
    }""")
    check(f"{label} mobile: no element wider than viewport", len(overflow_offenders) == 0, overflow_offenders)

    page.locator("#rtab-collisions").tap()
    page.wait_for_timeout(150)
    check(f"{label} mobile: collisions tab works", page.locator(".collision-card").count() == 4, page.locator(".collision-card").count())
    ov = page.evaluate("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth")
    check(f"{label} mobile: overflow 0 on collisions", ov <= 0, ov)

    page.locator("#rtab-export").tap()
    page.wait_for_timeout(150)
    check(f"{label} mobile: export tab works", "@theme" in txt(page, "#export-output") or ":root {" in txt(page, "#export-output"))
    ov = page.evaluate("Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth")
    check(f"{label} mobile: overflow 0 on export", ov <= 0, ov)

    page.locator("#preset-ecommerce").tap()
    page.wait_for_timeout(150)
    check(f"{label} mobile: preset tap → ecommerce 47 tokens", txt(page, "#stat-tokens") == "47", txt(page, "#stat-tokens"))
    page.locator("#rtab-tokens").tap()

    if shot_path:
        # scroll back to the top so the full-page screenshot starts at the hero
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(200)
        page.screenshot(path=str(shot_path), full_page=True)

    check(f"{label} mobile: console errors 0", len(errors) == 0, errors[:3])
    check(f"{label} mobile: failed responses 0", len(bad) == 0, bad[:3])
    check(f"{label} mobile: zero external requests", len(external(reqs, base)) == 0, external(reqs, base)[:3])
    ctx.close()


# --------------------------------------------------------------------------- #
# Bookmarklet on a third-party-style page (real anchor click)
# --------------------------------------------------------------------------- #

def bookmarklet_suite(browser, base, label, local=True, cross_url=None, overlay_shot=None, csp_url=None):
    print(f"\n[bookmarklet overlay: {label}]")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
    try:
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base.rstrip("/"))
    except Exception:
        pass

    # grab the bookmarklet URI from the live demo page
    page = ctx.new_page()
    errors, bad, reqs = [], [], []
    attach(page, errors, bad, reqs)
    page.goto(base, wait_until="load")
    page.wait_for_selector("#bookmarklet-link")
    page.wait_for_timeout(200)
    uri = page.locator("#bookmarklet-link").get_attribute("href")
    check(f"{label}: bookmarklet URI present on page", bool(uri) and uri.startswith("javascript:") and len(uri) > 20000, len(uri or ""))

    # third-party-style target page
    target = ctx.new_page()
    t_errors, t_bad, t_reqs = [], [], []
    attach(target, t_errors, t_bad, t_reqs)
    target.goto(urllib.parse.urljoin(base, "tests/target.html"), wait_until="load")
    target.wait_for_timeout(200)
    if local and cross_url:
        target.evaluate("""(url) => { const l = document.createElement('link'); l.rel='stylesheet'; l.id='cors-probe'; l.href=url; document.head.appendChild(l); }""", cross_url)
        target.wait_for_timeout(500)
    # inject a real anchor with the bookmarklet href and click it like a user would
    target.evaluate("""(href) => { const a = document.createElement('a'); a.id='bm-run'; a.href=href; a.textContent='RootToken'; a.style.cssText='position:fixed;bottom:12px;left:12px;z-index:99999;background:#fff;color:#111;padding:8px 12px;border:1px solid #000;border-radius:6px;font:13px sans-serif'; document.body.appendChild(a); }""", uri)
    target.click("#bm-run")
    target.wait_for_timeout(500)

    has_host = target.evaluate("!!document.getElementById('roottoken-overlay-host')")
    check(f"{label}: overlay opens on page via real bookmarklet click", has_host)
    if has_host:
        info = target.evaluate("""() => {
          const host = document.getElementById('roottoken-overlay-host');
          const sr = host.shadowRoot;
          const stats = Array.from(sr.querySelectorAll('.rt-stat b')).map(e => e.textContent);
          const panel = sr.querySelector('.rt-panel');
          const style = sr.querySelector('style');
          const visibleText = panel ? panel.innerText : '';
          const hostR = host.getBoundingClientRect();
          return {
            stats, visibleText,
            panelVisible: hostR.width > 200 && hostR.height > 200 && hostR.right <= window.innerWidth + 1,
            hasCollisionCard: sr.querySelectorAll('.rt-col').length,
            tokenRows: sr.querySelectorAll('.rt-row').length,
            collColor: sr.querySelector('.rt-col .rt-hex') ? sr.querySelector('.rt-col .rt-hex').textContent : ''
          };
        }""")
        check(f"{label}: overlay shows token/collision/scope stats", len(info["stats"]) == 3 and int(info["stats"][0]) >= 10 and int(info["stats"][1]) >= 2,
              info["stats"])
        check(f"{label}: overlay panel is on-screen", info["panelVisible"], info["panelVisible"])
        check(f"{label}: overlay lists collisions with hex", info["hasCollisionCard"] >= 1 and info["collColor"].startswith("#"), (info["hasCollisionCard"], info["collColor"]))
        check(f"{label}: overlay keeps original names (#7c3aed group)", "--brand" in info["visibleText"] and "--link-color" in info["visibleText"] and "--focus-ring" in info["visibleText"], info["visibleText"][:160])
        check(f"{label}: overlay token rows rendered", info["tokenRows"] >= 10, info["tokenRows"])
        if local and cross_url:
            check(f"{label}: overlay reports CORS-blocked sheet", "blocked by CORS" in info["visibleText"], info["visibleText"][:200])

        # copy CSS vars from inside the shadow DOM
        target.evaluate("() => document.getElementById('roottoken-overlay-host').shadowRoot.querySelector('[data-fmt=css]').click()")
        target.wait_for_timeout(350)
        clip = target.evaluate("async () => await navigator.clipboard.readText()")
        check(f"{label}: overlay Copy CSS vars → clipboard", "--brand: #7c3aed;" in clip and ":root {" in clip, clip[:80])
        status = target.evaluate("() => document.getElementById('roottoken-overlay-host').shadowRoot.querySelector('.rt-status').textContent")
        check(f"{label}: overlay status confirms copy", "copied" in status.lower(), status)

        # copy JSON from the shadow DOM
        target.evaluate("() => document.getElementById('roottoken-overlay-host').shadowRoot.querySelector('[data-fmt=json]').click()")
        target.wait_for_timeout(350)
        clip_json = target.evaluate("async () => await navigator.clipboard.readText()")
        try:
            parsed = json.loads(clip_json)
            ok_json = parsed.get("$extensions", {}).get("com.roottoken", {}).get("stats", {}).get("tokens", 0) >= 10
        except Exception:
            ok_json = False
        check(f"{label}: overlay Copy JSON → valid DTCG JSON", ok_json, clip_json[:80])

        if overlay_shot:
            target.evaluate("() => window.scrollTo(0, 0)")
            target.wait_for_timeout(150)
            target.screenshot(path=str(overlay_shot))

        # Esc closes; second click reopens (toggle)
        target.keyboard.press("Escape")
        target.wait_for_timeout(200)
        check(f"{label}: Esc closes overlay", not target.evaluate("!!document.getElementById('roottoken-overlay-host')"))
        target.click("#bm-run")
        target.wait_for_timeout(350)
        check(f"{label}: second bookmarklet click reopens overlay", target.evaluate("!!document.getElementById('roottoken-overlay-host')"))
        target.evaluate("() => document.getElementById('roottoken-overlay-host').shadowRoot.querySelector('.rt-x').click()")
        target.wait_for_timeout(150)
        check(f"{label}: close button closes overlay", not target.evaluate("!!document.getElementById('roottoken-overlay-host')"))
        check(f"{label}: overlay has no external requests", len([u for u in external(t_reqs, base) if not (local and cross_url and cross_url in u)]) == 0,
              external(t_reqs, base)[:3])
    check(f"{label}: target page console errors 0", len([e for e in t_errors if "Content Security Policy" not in e]) == 0, t_errors[:3])

    # strict CSP page (local only): the browser blocks javascript: URLs; nothing breaks
    if local and csp_url:
        csp = ctx.new_page()
        c_errors = []
        csp.on("console", lambda m: c_errors.append(m.text) if m.type == "error" else None)
        csp.goto(csp_url, wait_until="load")
        csp.wait_for_timeout(150)
        csp.evaluate("""(href) => { const a = document.createElement('a'); a.id='bm-run'; a.href=href; a.textContent='RootToken'; a.style.cssText='position:fixed;bottom:12px;left:12px;background:#fff;padding:8px;border:1px solid #000'; document.body.appendChild(a); }""", uri)
        csp.click("#bm-run")
        csp.wait_for_timeout(350)
        blocked = not csp.evaluate("!!document.getElementById('roottoken-overlay-host')")
        check(f"{label}: strict CSP blocks javascript: bookmarklet cleanly", blocked and any("Content Security Policy" in e for e in c_errors),
              (blocked, c_errors[:1]))
        check(f"{label}: CSP page itself unharmed", csp.title() == "Acme Analytics — RootToken bookmarklet test page", csp.title())
        csp.close()

    ctx.close()


# --------------------------------------------------------------------------- #
# MV3 extension popup UI (chrome.* APIs stubbed with a captured page payload)
# --------------------------------------------------------------------------- #

def extension_popup_suite(browser, base):
    print("\n[extension popup UI: extension/popup.html with stubbed chrome.* APIs]")
    ctx = browser.new_context(viewport={"width": 420, "height": 640}, device_scale_factor=1)
    try:
        ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base.rstrip("/"))
    except Exception:
        pass
    fixture = {
        "css": ":root { --color-brand: #3b82f6; --border-focus: #3b82f6; --text-link: #3b82f6; --space-4: 1rem; }\n[data-theme=\"dark\"] { --color-brand: #60a5fa; }\n.btn { background: var(--color-brand); }\na { color: var(--text-link); }",
        "computed": {"--color-brand": "#3b82f6"},
        "blockedSheets": 1,
        "blockedList": ["https://cdn.example.com/app.css"],
        "readableSheets": 1,
        "inlineStyleNodes": 0,
        "title": "Stubbed Tab",
        "url": "https://example.com/",
    }
    ctx.add_init_script("window.chrome = { runtime: {}, tabs: { query: function (q, cb) { cb([{ id: 7, url: 'https://example.com/' }]); } }, scripting: { executeScript: function (opts, cb) { cb([{ result: " + json.dumps(fixture) + " }]); } } };")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
    page.goto(base + "extension/popup.html", wait_until="load")
    page.wait_for_selector("#main:not([hidden])")
    page.wait_for_timeout(150)
    check("popup: page title from tab", txt(page, "#page-title") == "Stubbed Tab", txt(page, "#page-title"))
    check("popup: stats tokens 5 / collisions 2 (multi-token + dual-role brand) / scopes 2", (txt(page, "#s-tokens"), txt(page, "#s-collisions"), txt(page, "#s-scopes")) == ("5", "2", "2"),
          (txt(page, "#s-tokens"), txt(page, "#s-collisions"), txt(page, "#s-scopes")))
    check("popup: collision badge 2", txt(page, "#cbadge") == "2", txt(page, "#cbadge"))
    check("popup: CORS warning listed", "CORS" in txt(page, "#warnings"), txt(page, "#warnings")[:120])
    check("popup: 5 token rows", page.locator("#tokens .trow").count() == 5, page.locator("#tokens .trow").count())
    check("popup: collision token highlighted", page.locator("#tokens .trow.coll").count() >= 2, page.locator("#tokens .trow.coll").count())
    page.fill("#filter", "border")
    page.wait_for_timeout(100)
    check("popup: filter works", page.locator("#tokens .trow").count() == 1, page.locator("#tokens .trow").count())
    page.fill("#filter", "")
    page.click("#tab-collisions")
    page.wait_for_timeout(100)
    col_txt = txt(page, "#collisions")
    check("popup: collisions tab lists #3b82f6 group", "#3b82f6" in col_txt and "--border-focus" in col_txt and "--text-link" in col_txt, col_txt[:140])
    page.click("#tab-export")
    page.wait_for_timeout(100)
    out_css = txt(page, "#out")
    check("popup: export CSS variables", ":root {" in out_css and "--color-brand: #3b82f6;" in out_css)
    page.click("#copy")
    page.wait_for_timeout(300)
    check("popup: copy → clipboard", "--color-brand: #3b82f6;" in read_clip(page), read_clip(page)[:60])
    page.click('.seg button[data-fmt="tailwind"]')
    page.wait_for_timeout(100)
    tw = txt(page, "#out")
    check("popup: export Tailwind @theme", "@theme {" in tw and "--color-text-link: #3b82f6;" in tw and '--color-brand: #60a5fa;' in tw, tw[:160])
    page.click('.seg button[data-fmt="json"]')
    page.wait_for_timeout(100)
    try:
        dt = json.loads(txt(page, "#out"))
        ok = dt["color"]["color-brand"]["$value"] == "#3b82f6" and len(dt["$extensions"]["com.roottoken"]["roleCollisions"]) == 2
    except Exception as e:
        ok = False
    check("popup: export Design Tokens JSON", ok)
    check("popup: no page errors", len(errors) == 0, errors[:3])
    ctx.close()


# --------------------------------------------------------------------------- #
# Live URL main flow + evidence screenshots
# --------------------------------------------------------------------------- #

def live_desktop_screenshots(browser, base):
    print("\n[live evidence screenshots]")
    EVIDENCE.mkdir(exist_ok=True)
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, device_scale_factor=1)
    page = ctx.new_page()
    page.goto(base, wait_until="load")
    page.wait_for_selector("#token-list .token-row")
    page.wait_for_timeout(500)
    page.evaluate("window.scrollTo(0, 0)")
    page.wait_for_timeout(200)
    page.screenshot(path=str(EVIDENCE / "desktop-live.png"), full_page=True)
    check("evidence: desktop-live.png saved", (EVIDENCE / "desktop-live.png").exists() and (EVIDENCE / "desktop-live.png").stat().st_size > 100000,
          (EVIDENCE / "desktop-live.png").stat().st_size if (EVIDENCE / "desktop-live.png").exists() else 0)
    ctx.close()


def live_bookmarklet_overlay_screenshot(browser, base):
    print("\n[live evidence: bookmarklet overlay on the live page]")
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1)
    page = ctx.new_page()
    page.goto(base, wait_until="load")
    page.wait_for_selector("#bookmarklet-link")
    page.wait_for_timeout(300)
    uri = page.locator("#bookmarklet-link").get_attribute("href")
    page.evaluate("() => { document.getElementById('tool').scrollIntoView(); window.scrollBy(0, -60); }")
    page.wait_for_timeout(250)
    page.evaluate("""(href) => { const a = document.createElement('a'); a.id='bm-run'; a.href=href; a.style.display='none'; document.body.appendChild(a); }""", uri)
    page.evaluate("() => document.getElementById('bm-run').click()")
    page.wait_for_timeout(500)
    ok = page.evaluate("!!document.getElementById('roottoken-overlay-host')")
    check("live: bookmarklet overlay opens on the live site itself", ok)
    if ok:
        page.screenshot(path=str(EVIDENCE / "bookmarklet-overlay.png"))
        check("evidence: bookmarklet-overlay.png saved", (EVIDENCE / "bookmarklet-overlay.png").exists() and (EVIDENCE / "bookmarklet-overlay.png").stat().st_size > 50000,
              (EVIDENCE / "bookmarklet-overlay.png").stat().st_size)
    ctx.close()


# --------------------------------------------------------------------------- #
# main
# --------------------------------------------------------------------------- #

def main():
    print("RootToken E2E — local + live" if RUN_LIVE else "RootToken E2E — local only")
    package_checks()

    port = free_port()
    port2 = free_port()
    csp_body = (ROOT / "tests" / "target.html").read_bytes()
    srv = start_server(make_handler(ROOT, csp_body=csp_body), port)
    srv2 = start_server(make_handler(ROOT), port2)
    local_base = f"http://127.0.0.1:{port}/"
    cross_url = f"http://127.0.0.1:{port2}/cross.css"
    csp_url = f"http://127.0.0.1:{port}/tests/csp.html"

    launch_env = dict(os.environ)
    sysroot_lib = "/workspace/tmp/sysroot/usr/lib/x86_64-linux-gnu:/workspace/tmp/sysroot/lib/x86_64-linux-gnu"
    if Path("/workspace/tmp/sysroot/usr/lib/x86_64-linux-gnu").exists():
        launch_env["LD_LIBRARY_PATH"] = sysroot_lib + ((":" + launch_env["LD_LIBRARY_PATH"]) if launch_env.get("LD_LIBRARY_PATH") else "")
    if Path("/workspace/tmp/fonts.conf").exists():
        launch_env.setdefault("FONTCONFIG_FILE", "/workspace/tmp/fonts.conf")

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, env=launch_env)
        print("Chromium:", browser.version)

        demo_suite(browser, local_base, "local", local=True, cross_url=cross_url)
        mobile_suite(browser, local_base, "local")
        bookmarklet_suite(browser, local_base, "local", local=True, cross_url=cross_url, csp_url=csp_url)
        extension_popup_suite(browser, local_base)

        if RUN_LIVE:
            demo_suite(browser, LIVE_URL, "live", local=False)
            mobile_suite(browser, LIVE_URL, "live", shot_path=EVIDENCE / "mobile-live.png")
            bookmarklet_suite(browser, LIVE_URL, "live", local=False)
            live_desktop_screenshots(browser, LIVE_URL)
            live_bookmarklet_overlay_screenshot(browser, LIVE_URL)

        browser.close()

    srv.shutdown()
    srv2.shutdown()

    passed = sum(1 for r in results if r["ok"])
    failed = len(results) - passed
    report = {"passed": passed, "failed": failed, "total": len(results), "live": RUN_LIVE, "results": results}
    (ROOT / "tests" / "e2e_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"\n===== E2E RESULT: {passed} passed, {failed} failed, {len(results)} checks =====")
    if failed:
        print("FAILURES:")
        for r in results:
            if not r["ok"]:
                print(" -", r["name"], "—", r["detail"][:200])
        sys.exit(1)


if __name__ == "__main__":
    main()
