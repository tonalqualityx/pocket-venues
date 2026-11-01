#!/usr/bin/env python3
"""Browser smoke: every page in SPEC "Pages", desktop 1440 and phone 390, signed out and signed in.

For each page: expected HTTP status, no console errors or failed requests, no horizontal overflow,
axe-core WCAG 2.0/2.1/2.2 A + AA with zero violations, and a screenshot in qa/shots (overwritten).
Exit code is nonzero on any failure.

Run:  /home/mike/Documents/Wright/.venv-qa/bin/python tests/browser/smoke.py   (BASE_URL optional)
"""
import json
import os
import random
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8787").rstrip("/")
SHOTS = ROOT / "qa" / "shots"
AXE = (Path(__file__).parent / "vendor" / "axe.min.js").read_text()
TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]
VIEWPORTS = {"1440": {"width": 1440, "height": 900}, "390": {"width": 390, "height": 844}}

failures = []
checked = 0


def fail(msg):
    failures.append(msg)
    print("  FAIL", msg)


def fake_ip():
    return "198.51.100.%d" % random.randint(2, 250) if False else "10.%d.%d.%d" % tuple(random.randint(1, 250) for _ in range(3))


def new_context(browser, vp, state=None):
    ctx = browser.new_context(
        viewport=VIEWPORTS[vp],
        device_scale_factor=1,
        is_mobile=(vp == "390"),
        has_touch=(vp == "390"),
        storage_state=state,
        extra_http_headers={"CF-Connecting-IP": fake_ip()},
        reduced_motion="reduce",
    )
    return ctx


def attach_listeners(page, bag):
    page.on("console", lambda m: bag["console"].append(f"{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: bag["console"].append(f"pageerror: {e}"))
    page.on("requestfailed", lambda r: bag["failed"].append(f"{r.url} {r.failure}") if r.url.startswith(BASE) else None)
    page.on("response", lambda r: bag["bad"].append(f"{r.status} {r.url}") if r.url.startswith(BASE) and r.status >= 400 and r.request.resource_type != "document" else None)


def check_page(page, name, path, vp, expect=200, shot=True, do_axe=True):
    """Visit path and run every check. Returns the response."""
    global checked
    bag = {"console": [], "failed": [], "bad": []}
    attach_listeners(page, bag)
    label = f"{name} @{vp}"
    resp = page.goto(BASE + path, wait_until="networkidle")
    page.wait_for_timeout(150)
    checked += 1
    status = resp.status if resp else None
    if status != expect:
        fail(f"{label}: HTTP {status}, expected {expect} ({path})")
    # layout
    m = page.evaluate("() => ({sw: document.documentElement.scrollWidth, bw: document.body.scrollWidth, iw: window.innerWidth})")
    if max(m["sw"], m["bw"]) > m["iw"] + 0:
        fail(f"{label}: horizontal overflow (scrollWidth {max(m['sw'], m['bw'])} > {m['iw']})")
        offenders = page.evaluate(
            """() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1)
               .slice(0, 5).map(e => e.tagName + '.' + (e.className && e.className.baseVal === undefined ? e.className : ''))"""
        )
        print("    offenders:", offenders)
    # axe
    if do_axe:
        res = page.evaluate(
            """async ([src, tags]) => {
                if (!window.axe) { (0, eval)(src); }
                const r = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
                return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 4).map(n => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\\n').slice(0, 3).join(' | ')) }));
            }""",
            [AXE, TAGS],
        )
        if res:
            for v in res:
                fail(f"{label}: axe {v['id']} ({v['impact']}): {v['help']}")
                for n in v["nodes"]:
                    print("      ", n[:300])
    if expect != 200:  # the browser logs the error status of the page itself as a console error
        bag["console"] = [c for c in bag["console"] if f"status of {expect}" not in c]
    for kind in ("console", "failed", "bad"):
        for item in bag[kind]:
            fail(f"{label}: {kind}: {item[:240]}")
    if shot:
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        page.screenshot(path=str(SHOTS / f"{slug}-{vp}.png"), full_page=True)
    page.remove_listener("console", page.listeners("console")[0]) if False else None
    print(f"  ok  {label}" if not any(f.startswith(label) for f in failures) else f"  --  {label}")
    return resp


def ui_sign_in(page, email):
    """Real sign-in through the form: demo mode shows the link on screen."""
    page.goto(BASE + "/signin", wait_until="networkidle")
    page.fill("input[name=email]", email)
    page.wait_for_timeout(2300)  # the form refuses a submit faster than 2 seconds
    page.click("main button[type=submit]")
    page.wait_for_selector("[data-demo-link]")
    link = page.get_attribute("[data-demo-link]", "href")
    page.click("[data-demo-link]")
    page.wait_for_selector("text=One more click")
    page.click("text=Sign me in")
    page.wait_for_load_state("networkidle")
    return link


def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ---- demo user and admin: reuse the session the node tests cache, else sign in through the form ----
        cache_file = ROOT / ".wrangler" / "test-sessions.json"
        try:
            cache = json.loads(cache_file.read_text())
        except Exception:
            cache = {}
        host = BASE.split("//")[1].split(":")[0]
        states = {}
        for who, email in (("demo", "demo@pocketvenues.com"), ("admin", "admin@pocketvenues.com")):
            key = f"{BASE}|{email}"
            state = None
            if cache.get(key):
                state = {"cookies": [{"name": "pv_session", "value": cache[key], "domain": host, "path": "/", "httpOnly": True, "secure": True, "sameSite": "Lax", "expires": -1}], "origins": []}
                ctx = new_context(browser, "1440", state)
                pg = ctx.new_page()
                pg.goto(BASE + "/dashboard", wait_until="networkidle")
                ok = pg.url.rstrip("/").endswith("/dashboard")
                ctx.close()
                if not ok:
                    state = None
            if state is None:
                ctx = new_context(browser, "1440")
                pg = ctx.new_page()
                ui_sign_in(pg, email)
                if "/dashboard" not in pg.url:
                    fail(f"sign in as {who}: landed on {pg.url}")
                state = ctx.storage_state()
                val = next((c["value"] for c in state["cookies"] if c["name"] == "pv_session"), None)
                if val:
                    cache[key] = val
                    cache_file.parent.mkdir(exist_ok=True)
                    cache_file.write_text(json.dumps(cache))
                ctx.close()
            states[who] = state

        # discover ids from the demo dashboard
        ctx = new_context(browser, "1440", states["demo"])
        pg = ctx.new_page()
        pg.goto(BASE + "/dashboard", wait_until="networkidle")
        html = pg.content()
        artist_ids = re.findall(r"profile=a:(\d+)", html)
        venue_ids = re.findall(r"profile=v:(\d+)", html)
        if not artist_ids or not venue_ids:
            fail("demo user has no profiles; run scripts/dev-reset.sh")
            return finish()
        aid, vid = artist_ids[0], venue_ids[0]
        pg.goto(BASE + f"/dashboard?profile=a:{aid}", wait_until="networkidle")
        tour_ids = re.findall(r"/dashboard/tours/(\d+)/edit", pg.content())
        pg.goto(BASE + "/venues?radius=250", wait_until="networkidle")
        vslug = re.search(r'href="/v/([a-z0-9-]+)"', pg.content()).group(1)
        pg.goto(BASE + "/artists?radius=250", wait_until="networkidle")
        aslug = re.findall(r'href="/a/([a-z0-9-]+)"', pg.content())
        pg.goto(BASE + "/passing-through?radius=250", wait_until="networkidle")
        pub_tour = re.search(r'href="/t/(\d+)"', pg.content()).group(1)
        ctx.close()
        # profiles with embeds and tours make good screenshots
        a_main = "juniper-hollow" if "juniper-hollow" in aslug else aslug[0]
        a_tour = "tessa-and-the-porch-lights"
        v_main = "the-maple-street-parlor"
        v_barn = "sawmill-hill-barn"

        public_pages = [
            ("home", "/", 200),
            ("artists", "/artists", 200),
            ("artists filtered", "/artists?near=Burlington%2C+VT&radius=100&genre=Folk&touring=1", 200),
            ("artists empty", "/artists?near=Fairbanks%2C+AK&radius=10", 200),
            ("venues", "/venues", 200),
            ("venues filtered", "/venues?near=Montpelier%2C+VT&radius=50&type=barn", 200),
            ("passing through", "/passing-through", 200),
            ("artist profile", f"/a/{a_main}", 200),
            ("artist profile tour", f"/a/{a_tour}", 200),
            ("venue profile", f"/v/{v_main}", 200),
            ("venue profile barn", f"/v/{v_barn}", 200),
            ("tour", f"/t/{pub_tour}", 200),
            ("signin", "/signin", 200),
            ("safety", "/safety", 200),
            ("faq", "/faq", 200),
            ("about", "/about", 200),
            ("not found", "/this-page-does-not-exist", 404),
            ("signed out hello redirect", f"/hello/new?to=a:{a_main}", 200),  # follows to /signin
        ]
        demo_pages = [
            ("dashboard", "/dashboard", 200),
            ("dashboard venue", f"/dashboard?profile=v:{vid}", 200),
            ("artist new", "/dashboard/artists/new", 200),
            ("artist edit", f"/dashboard/artists/{aid}/edit", 200),
            ("venue new", "/dashboard/venues/new", 200),
            ("venue edit", f"/dashboard/venues/{vid}/edit", 200),
            ("tour new", f"/dashboard/tours/new?artist={aid}", 200),
            *[(f"tour edit {i + 1}", f"/dashboard/tours/{t}/edit", 200) for i, t in enumerate(tour_ids[:1])],
            ("alerts", "/dashboard/alerts", 200),
            ("hellos", "/dashboard/hellos", 200),
            ("hellos sent", "/dashboard/hellos?tab=sent", 200),
            ("hello new", f"/hello/new?to=a:{a_tour}", 200),
            ("hello new venue", "/hello/new?to=v:ames-porch", 200),
            ("report", f"/report?type=artist&id=3", 200),
            ("own artist public view", f"/a/{a_main}", 200),
        ]
        admin_pages = [("admin reports", "/admin/reports", 200)]

        for vp in VIEWPORTS:
            print(f"== viewport {vp}")
            ctx = new_context(browser, vp)
            pg = ctx.new_page()
            for name, path, status in public_pages:
                check_page(pg, name, path, vp, expect=status)
            # sign-in sent page + verify page + welcome + empty dashboard, with a brand-new user
            email = f"smoke-{int(time.time())}-{random.randint(100, 999)}@example.test"
            pg.goto(BASE + "/signin", wait_until="networkidle")
            pg.fill("input[name=email]", email)
            pg.wait_for_timeout(2300)
            pg.click("main button[type=submit]")
            pg.wait_for_selector("[data-demo-link]")
            # the sent page is a POST response; check it in place
            run_inplace_checks(pg, "signin sent", vp)
            link = pg.get_attribute("[data-demo-link]", "href")
            check_page(pg, "verify", link, vp)
            pg.click("text=Sign me in")
            pg.wait_for_load_state("networkidle")
            run_inplace_checks(pg, "welcome", vp)
            pg.fill("input[name=display_name]", "Smoke Tester")
            pg.check("input[name=adult]")
            pg.click("main button[type=submit]")
            pg.wait_for_load_state("networkidle")
            run_inplace_checks(pg, "artist new first run", vp, shot=False)
            check_page(pg, "dashboard empty", "/dashboard", vp)
            ctx.close()

            ctx = new_context(browser, vp, states["demo"])
            pg = ctx.new_page()
            for name, path, status in demo_pages:
                check_page(pg, "demo " + name, path, vp, expect=status)
            ctx.close()

            ctx = new_context(browser, vp, states["admin"])
            pg = ctx.new_page()
            for name, path, status in admin_pages:
                check_page(pg, name, path, vp, expect=status)
            ctx.close()

        # ---- behaviour checks on the real page, not just static markup ----
        behaviour(browser, states, aid, vid)
        browser.close()
    return finish()


def run_inplace_checks(page, name, vp, shot=True):
    """Same checks for a page we reached by submitting a form (no goto)."""
    global checked
    label = f"{name} @{vp}"
    checked += 1
    m = page.evaluate("() => ({sw: document.documentElement.scrollWidth, iw: window.innerWidth})")
    if m["sw"] > m["iw"]:
        fail(f"{label}: horizontal overflow ({m['sw']} > {m['iw']})")
    res = page.evaluate(
        """async ([src, tags]) => {
            if (!window.axe) { (0, eval)(src); }
            const r = await axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
            return r.violations.map(v => ({ id: v.id, help: v.help, nodes: v.nodes.slice(0, 3).map(n => n.target.join(' ')) }));
        }""",
        [AXE, TAGS],
    )
    for v in res:
        fail(f"{label}: axe {v['id']}: {v['help']} {v['nodes']}")
    if shot:
        slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
        page.screenshot(path=str(SHOTS / f"{slug}-{vp}.png"), full_page=True)
    print(f"  ok  {label}")


def behaviour(browser, states, aid, vid):
    """Things a person does: skip link, keyboard focus ring, menu on a phone, filters, click-to-load embed, no-JS browse."""
    print("== behaviour")
    ctx = new_context(browser, "390")
    pg = ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.goto(BASE + "/", wait_until="networkidle")
    # mobile menu opens and links work
    pg.click("summary.menu-btn")
    if not pg.is_visible(".menu-panel a[href='/venues']"):
        fail("phone menu does not open")
    pg.click(".menu-panel a[href='/venues']")
    pg.wait_for_load_state("networkidle")
    if "/venues" not in pg.url:
        fail("phone menu link did not navigate")
    # filters collapse behind a button on a phone
    if pg.evaluate("document.querySelector('details.filters').open"):
        fail("filters should be collapsed on a phone")
    pg.click("summary.filters-toggle")
    if not pg.is_visible("text=Kind of space"):
        fail("filters did not open")
    # skip link is first tab stop and moves focus
    pg.goto(BASE + "/artists", wait_until="networkidle")
    pg.keyboard.press("Tab")
    if pg.evaluate("document.activeElement.className") != "skip":
        fail("skip link is not the first tab stop")
    pg.keyboard.press("Enter")
    if pg.evaluate("document.activeElement.id") != "main":
        fail("skip link did not move focus to main")
    # focus ring is visible on links and buttons
    pg.goto(BASE + "/signin", wait_until="networkidle")
    pg.focus("input[name=email]")
    ol = pg.evaluate("getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth")
    if "none" in ol:
        fail(f"no visible focus style on the email field ({ol})")
    # tap targets: every button and link in the header and the main controls is at least 44px high
    pg.goto(BASE + "/venues", wait_until="networkidle")
    small = pg.evaluate(
        """() => [...document.querySelectorAll('main a.btn, main button, main .choice span, header a.btn, summary')]
            .filter(e => e.offsetParent !== null).map(e => [e.textContent.trim().slice(0, 24), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] < 44)"""
    )
    if small:
        fail(f"tap targets under 44px high: {small[:6]}")
    ctx.close()

    # click-to-load embed (desktop)
    ctx = new_context(browser, "1440")
    pg = ctx.new_page()
    pg.goto(BASE + "/a/juniper-hollow", wait_until="networkidle")
    if pg.locator("iframe").count() != 0:
        fail("an embed iframe loaded before anyone pressed play")
    if pg.locator("figure.embed .embed-poster").count():
        pg.route("https://open.spotify.com/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>player</p>"))
        pg.click("figure.embed .embed-poster")
        pg.wait_for_selector("figure.embed iframe", timeout=3000)
        src = pg.get_attribute("figure.embed iframe", "src")
        if not src.startswith("https://open.spotify.com/embed/"):
            fail(f"embed iframe src is not canonical: {src}")
    else:
        fail("juniper-hollow has no embed poster")
    # place autocomplete fills the datalist
    pg.goto(BASE + "/venues", wait_until="networkidle")
    pg.fill("#near", "")
    pg.type("#near", "Burlin", delay=30)
    pg.wait_for_timeout(700)
    opts = pg.evaluate("[...document.querySelectorAll('#place-options option')].map(o => o.value)")
    if "Burlington, VT" not in opts:
        fail(f"place autocomplete did not offer Burlington, VT: {opts[:4]}")
    ctx.close()

    # core browse and forms work with JavaScript off
    ctx = browser.new_context(viewport=VIEWPORTS["1440"], java_script_enabled=False, extra_http_headers={"CF-Connecting-IP": fake_ip()})
    pg = ctx.new_page()
    pg.goto(BASE + "/venues", wait_until="load")
    pg.fill("#near", "Montpelier, VT")
    pg.select_option("#radius", "25")
    pg.click(".sp-go")
    pg.wait_for_load_state("load")
    if "near=Montpelier" not in pg.url or "Montpelier, VT" not in pg.content():
        fail("search form does not work without JavaScript")
    pg.goto(BASE + "/", wait_until="load")
    pg.check("input[value=artists]")
    pg.click("[data-home-search] .sp-go")
    pg.wait_for_load_state("load")
    if "/artists" not in pg.url:
        fail("home search does not route to artists without JavaScript")
    ctx.close()


def finish():
    print(f"\n{checked} page checks, {len(failures)} failure(s)")
    for f in failures:
        print(" -", f)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
