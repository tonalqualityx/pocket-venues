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
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests" / "fixtures"
BASE = os.environ.get("BASE_URL", "http://127.0.0.1:8787").rstrip("/")
SHOTS = ROOT / "qa" / "shots"
AXE = (Path(__file__).parent / "vendor" / "axe.min.js").read_text()
TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]
VIEWPORTS = {"1440": {"width": 1440, "height": 900}, "390": {"width": 390, "height": 844}}

failures = []
checked = 0


def go(page, url):
    """goto, then wait for the network to settle. Pages with a Turnstile widget never go fully idle, so cap the wait."""
    resp = page.goto(url, wait_until="load")
    try:
        page.wait_for_load_state("networkidle", timeout=4000)
    except PWTimeout:
        pass
    return resp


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
        reduced_motion="reduce",
    )
    if "127.0.0.1" in BASE or "localhost" in BASE:
        # A spoofed CF-Connecting-IP only works locally; Cloudflare answers 1000 on the real edge.
        # Send it to our own server only: on a cross-origin request (the Turnstile widget) a custom header breaks the preflight.
        ip = fake_ip()
        ctx.route(BASE + "/**", lambda route: route.continue_(headers={**route.request.headers, "CF-Connecting-IP": ip}))
    key = os.environ.get("PREVIEW_KEY")
    if key:  # private preview gate: get the pv_preview cookie before anything else
        page = ctx.new_page()
        page.goto(BASE + "/preview?key=" + key)
        page.close()
    return ctx


# The real Turnstile widget (the preview's key) logs its own errors from inside Cloudflare's challenge frame. They are not ours.
TURNSTILE_FRAME = "https://challenges.cloudflare.com/"


def our_error(m):
    """A console error from our own pages and scripts (not from inside the Turnstile frame)."""
    return m.type == "error" and not (m.location or {}).get("url", "").startswith(TURNSTILE_FRAME)


def attach_listeners(page, bag):
    page.on("console", lambda m: bag["console"].append(f"{m.type}: {m.text}") if our_error(m) else None)
    page.on("pageerror", lambda e: bag["console"].append(f"pageerror: {e}"))
    page.on("requestfailed", lambda r: bag["failed"].append(f"{r.url} {r.failure}") if r.url.startswith(BASE) else None)
    page.on("response", lambda r: bag["bad"].append(f"{r.status} {r.url}") if r.url.startswith(BASE) and r.status >= 400 and r.request.resource_type != "document" else None)


def check_page(page, name, path, vp, expect=200, shot=True, do_axe=True):
    """Visit path and run every check. Returns the response."""
    global checked
    bag = {"console": [], "failed": [], "bad": []}
    attach_listeners(page, bag)
    label = f"{name} @{vp}"
    resp = go(page, BASE + path)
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


# Browser state of a member who can invite (the admin, or the demo account when no admin session exists). Set in main().
ARTIST_TABS = ["basics", "music", "shows", "contact"]
VENUE_TABS = ["basics", "space", "shows", "contact", "alerts"]
INVITER = {"state": None}
DEMO_INVITE = "/join?code=demo-invite-open-door-0001"  # the waiting invite in seed/demo.sql, never consumed here


def wait_turnstile(page):
    """Turnstile (always-pass test key locally) fills a hidden input once the widget has run. Submit only after that.
    No widget on the page (Turnstile off, as on the preview until a real key is set) means nothing to wait for."""
    if page.locator(".cf-turnstile").count() == 0:
        return
    page.wait_for_function(
        "() => { const i = document.querySelector('input[name=\"cf-turnstile-response\"]'); return !!i && i.value.length > 0; }",
        timeout=30000,
    )


def make_invite(browser):
    """A fresh invite link, made through the real /invites form by a member who can invite.
    Remote runs have no admin, and the demo member's 5 invites run out, so scripts/remote-smoke.sh pre-mints
    codes in the preview database and passes them in SMOKE_INVITE_CODES (comma separated)."""
    pre = [c for c in os.environ.get("SMOKE_INVITE_CODES", "").split(",") if c]
    if pre:
        INVITER["last"] = INVITER.setdefault("used", 0) % len(pre)
        INVITER["used"] += 1
        return "/join?code=" + pre[INVITER["last"]]
    ctx = new_context(browser, "1440", INVITER["state"])
    pg = ctx.new_page()
    go(pg, BASE + "/invites")
    pg.fill("input[name=email]", f"invitee-{int(time.time())}-{random.randint(1000, 9999)}@example.test")
    wait_turnstile(pg)
    pg.click("main form button[type=submit]")
    pg.wait_for_selector("[data-invite-link]")
    link = pg.input_value("[data-invite-link]")
    ctx.close()
    return link.replace(BASE, "")


def minted_link():
    """The sign-in link scripts/remote-smoke.sh made for the invite make_invite last handed out, or None on a local run.
    The preview runs the real Turnstile widget, which a headless browser cannot pass, so a remote run skips the sign-in form
    and opens the link the form would have shown (bound to the same invite, so the new account is still made from it)."""
    links = [l for l in os.environ.get("SMOKE_SIGNIN_LINKS", "").split(",") if l]
    if not links or "last" not in INVITER:
        return None
    return "/auth/verify?token=" + links[INVITER["last"] % len(links)].split("|", 1)[1]


def ui_sign_in(page, email, via="/signin"):
    """Real sign-in through the form: demo mode shows the link on screen. via is /signin or an invite's /join link."""
    go(page, BASE + via)
    page.fill("input[name=email]", email)
    page.wait_for_timeout(2300)  # the form refuses a submit faster than 2 seconds
    wait_turnstile(page)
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
        # SMOKE_ONLY=nojs reruns just the no-JS upload (the preview's sign-in rate limit can stop a full run there).
        if os.environ.get("SMOKE_ONLY") == "nojs":
            no_js_photo_upload(browser)
            browser.close()
            return finish()

        # ---- demo user and admin: reuse the session the node tests cache, else sign in through the form ----
        cache_file = ROOT / ".wrangler" / "test-sessions.json"
        try:
            cache = json.loads(cache_file.read_text())
        except Exception:
            cache = {}
        host = BASE.split("//")[1].split(":")[0]
        states = {}
        # On the shared preview the admin link is off by design (DEMO_SHOW_ADMIN_LINK=false), so skip admin there.
        who_list = (("demo", "demo@pocketvenues.com"),) if os.environ.get("PREVIEW_KEY") else (("demo", "demo@pocketvenues.com"), ("admin", "admin@pocketvenues.com"))
        if os.environ.get("SMOKE_DEMO_SESSION"):  # remote run: scripts/remote-smoke.sh made a session, the form is behind Turnstile
            cache[f"{BASE}|demo@pocketvenues.com"] = os.environ["SMOKE_DEMO_SESSION"]
        for who, email in who_list:
            key = f"{BASE}|{email}"
            state = None
            if cache.get(key):
                state = {"cookies": [{"name": "pv_session", "value": cache[key], "domain": host, "path": "/", "httpOnly": True, "secure": True, "sameSite": "Lax", "expires": -1}], "origins": []}
                ctx = new_context(browser, "1440", state)
                pg = ctx.new_page()
                go(pg, BASE + "/dashboard")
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

        INVITER["state"] = states.get("admin") or states["demo"]

        # discover ids from the demo dashboard
        ctx = new_context(browser, "1440", states["demo"])
        pg = ctx.new_page()
        go(pg, BASE + "/dashboard")
        html = pg.content()
        artist_ids = re.findall(r"profile=a:(\d+)", html)
        venue_ids = re.findall(r"profile=v:(\d+)", html)
        if not artist_ids or not venue_ids:
            fail("demo user has no profiles; run scripts/dev-reset.sh")
            return finish()
        aid, vid = artist_ids[0], venue_ids[0]
        go(pg, BASE + f"/dashboard?profile=a:{aid}")
        tour_ids = re.findall(r"/dashboard/tours/(\d+)/edit", pg.content())
        go(pg, BASE + "/venues?radius=250")
        vslug = re.search(r'href="/v/([a-z0-9-]+)"', pg.content()).group(1)
        # hello ids for the hello page checks: listing the inbox marks nothing seen, only opening a hello does
        go(pg, BASE + "/dashboard/hellos")
        waiting_hello = (re.findall(r'href="/dashboard/hellos/(\d+)"', pg.content()) or [None])[0]
        go(pg, BASE + "/dashboard/hellos?tab=accepted")
        accepted_hello = (re.findall(r'href="/dashboard/hellos/(\d+)"', pg.content()) or [None])[0]
        if not waiting_hello or not accepted_hello:
            fail("demo user has no waiting and accepted hellos; run scripts/dev-reset.sh")
        go(pg, BASE + "/artists?radius=250")
        aslug = re.findall(r'href="/a/([a-z0-9-]+)"', pg.content())
        go(pg, BASE + "/passing-through?radius=250")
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
            ("artists medium", "/artists?near=Burlington%2C+VT&radius=250&medium=comedy", 200),
            ("artists empty", "/artists?near=Fairbanks%2C+AK&radius=10", 200),
            ("venues empty", "/venues?near=Fairbanks%2C+AK&radius=10", 200),
            ("venues empty filtered", "/venues?near=Fairbanks%2C+AK&radius=250&type=barn", 200),
            ("passing through empty", "/passing-through?near=Fairbanks%2C+AK&radius=10", 200),
            ("venues", "/venues", 200),
            ("venues filtered", "/venues?near=Montpelier%2C+VT&radius=50&type=barn", 200),
            ("passing through", "/passing-through", 200),
            ("artist profile", f"/a/{a_main}", 200),
            ("artist profile tour", f"/a/{a_tour}", 200),
            ("venue profile", f"/v/{v_main}", 200),
            ("venue profile barn", f"/v/{v_barn}", 200),
            ("tour", f"/t/{pub_tour}", 200),
            ("signin", "/signin", 200),
            ("join valid", DEMO_INVITE, 200),
            ("join invalid", "/join?code=not-a-real-invite-code-0000", 410),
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
            *[(f"artist edit {t}", f"/dashboard/artists/{aid}/edit" + ("" if t == "basics" else f"?tab={t}"), 200) for t in ARTIST_TABS],
            ("venue new", "/dashboard/venues/new", 200),
            *[(f"venue edit {t}", f"/dashboard/venues/{vid}/edit" + ("" if t == "basics" else f"?tab={t}"), 200) for t in VENUE_TABS],
            ("tour new", f"/dashboard/tours/new?artist={aid}", 200),
            *[(f"tour edit {i + 1}", f"/dashboard/tours/{t}/edit", 200) for i, t in enumerate(tour_ids[:1])],
            *[(f"tour edit dates {i + 1}", f"/dashboard/tours/{t}/edit?step=dates", 200) for i, t in enumerate(tour_ids[:1])],
            *[(f"tour edit needs {i + 1}", f"/dashboard/tours/{t}/edit?step=needs", 200) for i, t in enumerate(tour_ids[:1])],
            ("alerts", "/dashboard/alerts", 200),
            ("hellos", "/dashboard/hellos", 200),
            ("hellos sent", "/dashboard/hellos?tab=sent", 200),
            ("hellos accepted", "/dashboard/hellos?tab=accepted", 200),
            ("hellos closed", "/dashboard/hellos?tab=closed", 200),
            ("hello page waiting", f"/dashboard/hellos/{waiting_hello}", 200),
            ("hello page accepted", f"/dashboard/hellos/{accepted_hello}", 200),
            ("hello page not found", "/dashboard/hellos/999999999", 404),
            ("hello new", f"/hello/new?to=a:{a_tour}", 200),
            ("hello new venue", "/hello/new?to=v:ames-porch", 200),
            ("invites", "/invites", 200),
            ("account", "/account", 200),
            ("account name", "/account/name", 200),
            ("account blocked", "/account/blocked", 200),
            ("notifications", "/account/notifications", 200),
            ("report", f"/report?type=artist&id=3", 200),
            ("own artist public view", f"/a/{a_main}", 200),
        ]
        admin_pages = [("admin home", "/admin", 200), ("admin members", "/admin/members", 200), ("admin members suspended", "/admin/members?filter=suspended", 200), ("admin members search", "/admin/members?q=demo", 200), ("admin member", "/admin/members/1", 200), ("admin reports", "/admin/reports", 200), ("admin reports resolved", "/admin/reports?tab=resolved", 200), ("admin email", "/admin/email", 200), ("admin invites", "/admin/invites", 200), ("admin photos", "/admin/photos", 200), ("admin settings", "/admin/settings", 200), ("admin settings open signup", "/admin/settings/open-signup", 200), ("admin suspend confirm", "/admin/members/3/suspend", 200), ("admin log", "/admin/log", 200)]

        for vp in VIEWPORTS:
            print(f"== viewport {vp}")
            ctx = new_context(browser, vp)
            pg = ctx.new_page()
            for name, path, status in public_pages:
                check_page(pg, name, path, vp, expect=status)
                if name == "artists empty":
                    empty_state_checks(pg, f"{name} @{vp}", r"No artists within 10 miles", r"^/artists\?near=Fairbanks.*radius=25$")
                elif name == "venues empty":
                    empty_state_checks(pg, f"{name} @{vp}", r"No spaces within 10 miles", r"^/venues\?near=Fairbanks.*radius=25$")
                elif name == "venues empty filtered":
                    empty_state_checks(pg, f"{name} @{vp}", r"No spaces within 250 miles", r"^/venues\?near=Fairbanks.*radius=250$")
                elif name == "passing through empty":
                    empty_state_checks(pg, f"{name} @{vp}", r"No tours within 10 miles", r"^/passing-through\?near=Fairbanks.*radius=25$")
            # sign-in sent page + verify page + welcome + empty dashboard, with a brand-new user
            email = f"smoke-{int(time.time())}-{random.randint(100, 999)}@example.test"
            join = make_invite(browser)
            check_page(pg, "join", join, vp)
            link = minted_link()
            if link:
                print(f"  skip  signin sent @{vp} (the form needs Turnstile, which a remote run cannot pass)")
            else:
                pg.fill("input[name=email]", email)
                pg.wait_for_timeout(2300)
                wait_turnstile(pg)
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
            pg.click("label.role-card:has(input[value=both])")
            pg.check("input[name=adult]")
            pg.click("main button[type=submit]")
            pg.wait_for_load_state("networkidle")
            if not pg.url.endswith("/welcome/artist"):
                fail(f"welcome @{vp}: Both should lead to /welcome/artist, landed on {pg.url}")
            check_page(pg, "dashboard empty", "/dashboard", vp)
            onboarding_steps(pg, vp)
            # a member with no hellos and nothing saved: every one of these lists is empty, and each says so with one button
            for name, path, title_re, href_re in [
                ("hellos waiting empty", "/dashboard/hellos", r"No hellos waiting", r"^/dashboard$"),
                ("hellos accepted empty", "/dashboard/hellos?tab=accepted", r"Nothing accepted yet", r"^/dashboard/hellos$"),
                ("hellos sent empty", "/dashboard/hellos?tab=sent", r"You have no hellos out", r"^/(artists|venues)$"),
                ("hellos closed empty", "/dashboard/hellos?tab=closed", r"Nothing closed", r"^/dashboard/hellos$"),
                ("saved artists empty", "/saved", r"No saved artists yet", r"^/artists$"),
                ("saved spaces empty", "/saved?tab=spaces", r"No saved spaces yet", r"^/venues$"),
                ("blocked empty", "/account/blocked", r"You have not blocked anyone", r"^/account$"),
            ]:
                check_page(pg, name, path, vp)
                empty_state_checks(pg, f"{name} @{vp}", title_re, href_re)
            ctx.close()

            ctx = new_context(browser, vp, states["demo"])
            pg = ctx.new_page()
            for name, path, status in demo_pages:
                check_page(pg, "demo " + name, path, vp, expect=status)
                if name in ("hello new", "hello new venue"):
                    composer_checks(pg, f"demo {name} @{vp}")
                elif name == "report":
                    report_checks(pg, f"demo {name} @{vp}")
            ctx.close()

            ctx = new_context(browser, vp, states.get("admin"))
            pg = ctx.new_page()
            for name, path, status in (admin_pages if "admin" in states else []):
                check_page(pg, name, path, vp, expect=status)
            ctx.close()

        # ---- behaviour checks on the real page, not just static markup ----
        behaviour(browser, states, aid, vid)
        say_hello_bar(browser, v_main)
        for vp in VIEWPORTS:
            tour_editor_steps(browser, states, vp, aid)
            editor_tabs(browser, states, vp, aid, vid)
        editor_tabs_no_js(browser, states, vid)
        initials_fit(browser, states)
        for vp in VIEWPORTS:
            hello_more_menu(browser, states, vp, waiting_hello, "waiting")
            hello_more_menu(browser, states, vp, accepted_hello, "accepted")
        tab_bar_checks(browser, states, v_main)
        saved_checks(browser, states)
        empty_scenarios(browser, states)
        browse_sheet(browser)
        browse_map(browser, states)
        for vp in VIEWPORTS:
            real_photo_upload(browser, vp)
        no_js_photo_upload(browser)
        locked_preview_page(browser)
        browser.close()
    return finish()


def locked_preview_page(browser):
    """The 401 private preview page (plan section 5). The local server runs without PREVIEW_KEY, so the gate is off here:
    ask the real gate for its answer in Node (a key set, no cookie) and check that exact page, at both widths, with axe."""
    js = (
        "import { gate } from './src/lib/gate.js';"
        "const r = await gate(new Request('http://pv.test/'), { PREVIEW_KEY: 'smoke-preview-key' }, '/');"
        "process.stdout.write(JSON.stringify({ status: r.status, html: await r.text() }));"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", js], cwd=ROOT, capture_output=True, text=True, timeout=30)
    if out.returncode != 0:
        fail(f"preview locked: could not render the gate page: {out.stderr[:300]}")
        return
    res = json.loads(out.stdout)
    if res["status"] != 401:
        fail(f"preview locked: the gate answered {res['status']}, expected 401")
    for vp in VIEWPORTS:
        ctx = browser.new_context(viewport=VIEWPORTS[vp], device_scale_factor=1, is_mobile=(vp == "390"), has_touch=(vp == "390"), reduced_motion="reduce")
        pg = ctx.new_page()
        pg.set_content(res["html"], wait_until="load")
        if pg.locator("h1").inner_text().strip() != "This is a private preview.":
            fail(f"preview locked @{vp}: the heading should read 'This is a private preview.'")
        if pg.locator("nav, a").count():
            fail(f"preview locked @{vp}: the page should have no navigation or links")
        run_inplace_checks(pg, "preview locked", vp)
        ctx.close()


def tour_editor_steps(browser, states, vp, aid):
    """The tour editor with JavaScript on: Route (chips), Dates (range picker open, a range chosen, the Set button states it), What you need.
    Each step is screenshotted and axe checked at this viewport. Nothing is saved (the form is never posted with go=save)."""
    import datetime as dt
    print(f"== tour editor steps @{vp}")
    ctx = new_context(browser, vp, states["demo"])
    pg = ctx.new_page()
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if our_error(m) else None)
    go(pg, BASE + f"/dashboard/tours/new?artist={aid}")
    run_inplace_checks(pg, "tour new route", vp)
    pg.fill("input[name=title]", "Smoke Run")
    for town in ("Burlington, VT", "Albany, NY", "Hudson, NY"):
        pg.fill("#add-town-input", town)
        pg.click("[data-add-town]")
    if pg.locator(".stop-chip").count() != 3:
        fail(f"tour editor @{vp}: expected 3 town chips, found {pg.locator('.stop-chip').count()}")
    pg.click('button[aria-label="Move down Burlington, VT"]')
    first = pg.locator(".stop-chip-name").first.text_content()
    if first != "Albany, NY":
        fail(f"tour editor @{vp}: Move down did not reorder the chips (first is {first})")
    pg.click('button[aria-label="Remove Hudson, NY"]')
    off = pg.evaluate("() => [...document.querySelectorAll('.stop-chip button')].filter(b => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > window.innerWidth; }).length")
    if off:
        fail(f"tour editor @{vp}: {off} chip button(s) outside the viewport")
    run_inplace_checks(pg, "tour new route chips", vp)
    pg.fill("#add-town-input", "Hudson, NY")
    pg.click("[data-add-town]")
    pg.click(".form-actions button[value=next]")
    pg.wait_for_load_state("networkidle")
    if pg.locator("fieldset[data-range]").count() != 3:
        fail(f"tour editor @{vp}: Dates step should show 3 stops, found {pg.locator('fieldset[data-range]').count()}")
    run_inplace_checks(pg, "tour new dates", vp)
    fs = pg.locator("fieldset[data-range]").first
    fs.locator(".range > button").first.click()

    def click_day(day):
        key = day.isoformat()
        for _ in range(3):
            if fs.locator(f'[data-date="{key}"]').count():
                break
            fs.locator('[aria-label="Next month"]').click()
        fs.locator(f'[data-date="{key}"]').click()

    d1 = dt.date.today() + dt.timedelta(days=10)
    if (d1 + dt.timedelta(days=2)).month != d1.month:
        # the picker shows one month at a time: keep the three days in one month
        d1 = (d1 + dt.timedelta(days=2)).replace(day=1)
    d2 = d1 + dt.timedelta(days=2)
    click_day(d1)
    click_day(d2)
    mon = lambda d: d.strftime("%b")
    want = f"Set {mon(d1)} {d1.day} to {d2.day}" if d1.month == d2.month else f"Set {mon(d1)} {d1.day} to {mon(d2)} {d2.day}"
    if d1.year != d2.year:
        want = f"Set {mon(d1)} {d1.day}, {d1.year} to {mon(d2)} {d2.day}, {d2.year}"
    got = fs.locator(".range-foot .btn-primary").text_content()
    if got != want:
        fail(f"tour editor @{vp}: range button says {got!r}, expected {want!r}")
    pressed = fs.locator('.range-day[aria-pressed="true"]').count()
    if pressed != 3:
        fail(f"tour editor @{vp}: expected 3 chosen days, found {pressed}")
    run_inplace_checks(pg, "tour new dates range picker open", vp)
    fs.locator(".range-foot .btn-primary").click()
    if fs.locator("input[name$=_from]").input_value() != d1.isoformat() or fs.locator("input[name$=_to]").input_value() != d2.isoformat():
        fail(f"tour editor @{vp}: Set did not write the From and To dates")
    # change a town in place: go back to Route, change the first chip, and its dates must still be there on the Dates step
    pg.click(".form-actions button[value=back]")
    pg.wait_for_load_state("networkidle")
    pg.click('button[aria-label="Change town Albany, NY"]')
    pg.fill('input[aria-label="Town for stop 1"]', "Rochester, NY")
    run_inplace_checks(pg, "tour new route change town", vp)
    pg.keyboard.press("Enter")
    if pg.locator(".stop-chip-name").first.text_content() != "Rochester, NY":
        fail(f"tour editor @{vp}: Change town did not rename the chip")
    pg.click(".form-actions button[value=next]")
    pg.wait_for_load_state("networkidle")
    fs = pg.locator("fieldset[data-range]").first
    if "Rochester, NY" not in fs.locator("legend").text_content() or fs.locator("input[name$=_from]").input_value() != d1.isoformat() or fs.locator("input[name$=_to]").input_value() != d2.isoformat():
        fail(f"tour editor @{vp}: changing a town lost the stop's dates")
    # chip buttons sit in a tidy grid inside the viewport
    for i in (1, 2):
        d = dt.date.today() + dt.timedelta(days=20 + i * 7)
        pg.locator("fieldset[data-range]").nth(i).locator("input[name$=_from]").evaluate("(e, v) => { e.value = v }", d.isoformat())
        pg.locator("fieldset[data-range]").nth(i).locator("input[name$=_to]").evaluate("(e, v) => { e.value = v }", d.isoformat())
    pg.click(".form-actions button[value=next]")
    pg.wait_for_load_state("networkidle")
    if pg.locator("main h2", has_text="The ask").count() != 1:
        fail(f"tour editor @{vp}: Next from Dates did not reach What you need")
    run_inplace_checks(pg, "tour new needs", vp)
    if errors:
        fail(f"tour editor @{vp}: console errors {errors[:3]}")
    ctx.close()


def hello_more_menu(browser, states, vp, hello_id, state):
    """The More menu on a hello page opens from the keyboard, lists Report then Block (red, last), stays inside the viewport and is axe clean while open."""
    print(f"== hello More menu ({state}) @{vp}")
    ctx = new_context(browser, vp, states["demo"])
    pg = ctx.new_page()
    go(pg, BASE + f"/dashboard/hellos/{hello_id}")
    pg.focus("summary.more-summary")
    pg.keyboard.press("Enter")
    if not pg.evaluate("document.querySelector('details.more-menu').open"):
        fail(f"hello More menu @{vp}: did not open from the keyboard")
    names = pg.evaluate("() => [...document.querySelectorAll('.more-panel a, .more-panel button')].map(e => e.textContent.trim())")
    if names != ["Report", "Block"]:
        fail(f"hello More menu @{vp}: items are {names}, expected Report then Block")
    color = pg.evaluate("() => getComputedStyle(document.querySelector('.more-block')).color")
    if not color.startswith("rgb(163"):
        fail(f"hello More menu @{vp}: Block is not red ({color})")
    small = pg.evaluate("() => [...document.querySelectorAll('summary.more-summary, .more-panel a, .more-panel button')].map(e => Math.round(e.getBoundingClientRect().height)).filter(h => h < 44)")
    if small:
        fail(f"hello More menu @{vp}: tap targets under 44px high: {small}")
    outside = pg.evaluate("() => [...document.querySelectorAll('.more-panel a, .more-panel button')].map(e => e.getBoundingClientRect()).filter(r => r.left < 0 || r.right > window.innerWidth).length")
    if outside:
        fail(f"hello More menu ({state}) @{vp}: {outside} item(s) open outside the viewport")
    run_inplace_checks(pg, f"hello page more menu open {state}", vp)
    pg.keyboard.press("Escape")
    if pg.evaluate("document.querySelector('details.more-menu').open"):
        fail(f"hello More menu @{vp}: Escape did not close it")
    ctx.close()


def onboarding_steps(pg, vp):
    """Plan 6.10: walk every onboarding step of the artist path, then (Both) the venue path, then You're in.
    Each screen gets the full checks (axe, overflow, screenshot) and must show the progress dots, Back and Continue."""
    print(f"== onboarding steps @{vp}")

    def screen(name, publish=False):
        pg.wait_for_load_state("networkidle")
        run_inplace_checks(pg, "onboarding " + name, vp)
        if pg.locator(".onb-dots li").count() != 7 or pg.locator(".onb-dots [aria-current=step]").count() != 1:
            fail(f"onboarding {name} @{vp}: expected 7 progress dots with one current")
        if pg.locator("main .onb-actions a:text-is('Back')").count() != 1:
            fail(f"onboarding {name} @{vp}: no Back")
        cont = "Publish and continue" if publish else "Continue"
        if pg.locator(f"main .onb-actions :text-is('{cont}')").count() != 1:
            fail(f"onboarding {name} @{vp}: no {cont}")

    def cont():
        pg.click("main .onb-actions button[type=submit]")

    go(pg, BASE + "/welcome/artist")
    screen("artist name")
    pg.fill("input[name=name]", f"Smoke Onboard {vp} {random.randint(1000, 9999)}")
    pg.fill("input[name=place]", "Montpelier, VT")
    cont()
    screen("artist genres")
    pg.click("label.choice:has(input[name=genres][value=Folk])")
    cont()
    screen("artist track")
    pg.click("main .onb-actions a:text-is('Skip')")
    screen("artist photo")
    pg.click("main .onb-actions a:text-is('Skip')")
    screen("artist preview")
    if pg.locator(".onb-preview article").count() != 1:
        fail(f"onboarding artist preview @{vp}: no card")
    pg.click("main .onb-actions a:text-is('Continue')")
    screen("artist safety", publish=True)
    if pg.locator(".onb-safety li").count() != 4:
        fail(f"onboarding artist safety @{vp}: expected four safety lines")
    pg.check("input[name=safety_ok]")
    cont()
    screen("venue name")
    if "/welcome/venue" not in pg.url:
        fail(f"onboarding @{vp}: Both should go on to the venue path, landed on {pg.url}")
    # Back from the first venue step returns to the welcome step, and Continue comes back to the space
    pg.click("main .onb-actions a:text-is('Back')")
    pg.wait_for_load_state("networkidle")
    if not pg.url.endswith("/welcome"):
        fail(f"onboarding venue Back @{vp}: expected /welcome, got {pg.url}")
    cont()
    pg.wait_for_load_state("networkidle")
    if not pg.url.endswith("/welcome/venue"):
        fail(f"onboarding welcome again @{vp}: expected /welcome/venue, got {pg.url}")
    pg.fill("input[name=name]", f"Smoke Room {vp} {random.randint(1000, 9999)}")
    pg.fill("input[name=place]", "Montpelier, VT")
    cont()
    screen("venue space")
    cont()
    screen("venue sound")
    pg.click("label.choice:has(input[name=offers][value=food])")
    cont()
    screen("venue photo")
    pg.click("main .onb-actions a:text-is('Skip')")
    screen("venue preview")
    pg.click("main .onb-actions a:text-is('Continue')")
    screen("venue safety", publish=True)
    pg.check("input[name=safety_ok]")
    cont()
    pg.wait_for_load_state("networkidle")
    run_inplace_checks(pg, "onboarding you are in", vp)
    if not pg.url.endswith("/welcome/done") or pg.locator(".onb-next li").count() != 3:
        fail(f"onboarding @{vp}: expected You're in with three next things at /welcome/done, got {pg.url}")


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


SAND = "rgb(241, 231, 214)"  # --sand


def empty_state_checks(pg, label, title_re, href_re=None, index=0):
    """The page shows one empty state: a sand band with a title, a line of why and what next, and exactly one primary button."""
    info = pg.evaluate(
        """(idx) => {
            const e = document.querySelectorAll('.empty')[idx];
            if (!e) return null;
            const r = e.getBoundingClientRect();
            return {
                bg: getComputedStyle(e).backgroundColor,
                title: (e.querySelector('.empty-title') || {}).textContent || '',
                text: [...e.querySelectorAll('p')].map(p => p.textContent).join(' '),
                buttons: [...e.querySelectorAll('.btn')].map(b => ({ cls: b.className, href: b.getAttribute('href') || '', w: b.getBoundingClientRect().width })),
                inView: r.left >= 0 && r.right <= window.innerWidth,
            };
        }""",
        index,
    )
    if not info:
        fail(f"{label}: no empty state #{index + 1} on the page")
        return
    if info["bg"] != SAND:
        fail(f"{label}: the empty state is not on the sand band ({info['bg']})")
    if not re.search(title_re, info["title"]):
        fail(f"{label}: empty title is {info['title']!r}, expected {title_re}")
    if len(info["text"].strip()) < 20:
        fail(f"{label}: the empty state has no line of why and what next")
    if len(info["buttons"]) != 1:
        fail(f"{label}: the empty state has {len(info['buttons'])} buttons, expected 1")
    else:
        b = info["buttons"][0]
        if "btn-primary" not in b["cls"]:
            fail(f"{label}: the empty state button is not primary ({b['cls']})")
        if href_re and not re.search(href_re, b["href"].replace("&amp;", "&")):
            fail(f"{label}: the empty state button goes to {b['href']}, expected {href_re}")
        if b["w"] < 44:
            fail(f"{label}: the empty state button is too narrow to tap ({b['w']}px)")
    if not info["inView"]:
        fail(f"{label}: the empty state runs off the screen")


def composer_checks(pg, label):
    """The hello composer: the target as a small card above the form, and the safety line with a link to /safety."""
    info = pg.evaluate(
        """() => {
            const t = document.querySelector('[data-hello-target]');
            const form = document.querySelector('form.stack');
            const link = [...document.querySelectorAll('.lock-note a')].find(a => a.textContent.trim() === 'Read the safety guide');
            const card = t && t.querySelector('.card');
            const r = card && card.getBoundingClientRect();
            return {
                hasTarget: !!t, hasCard: !!card, cardH: r ? r.height : 0, cardW: r ? r.width : 0,
                above: !!(t && form && (t.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING)),
                line: ((document.querySelector('.lock-note p') || {}).textContent || '').replace(/\\s+/g, ' ').trim(),
                href: link ? link.getAttribute('href') : null,
                vw: window.innerWidth,
            };
        }"""
    )
    if not (info["hasTarget"] and info["hasCard"]):
        fail(f"{label}: no profile card at the top of the composer")
    else:
        if not info["above"]:
            fail(f"{label}: the profile card is not above the form")
        if info["cardH"] > 220:
            fail(f"{label}: the profile card is not compact ({info['cardH']:.0f}px tall)")
        if info["cardW"] > info["vw"]:
            fail(f"{label}: the profile card is wider than the screen")
    if info["line"] != "Keep contact on Pocket Venues until you are comfortable. Read the safety guide.":
        fail(f"{label}: the safety line reads {info['line']!r}")
    if info["href"] != "/safety":
        fail(f"{label}: the safety guide link goes to {info['href']!r}")


def report_checks(pg, label):
    """The report form keeps its five reasons and shows each one's gloss, tied to its radio with aria-describedby."""
    rows = pg.evaluate(
        """() => [...document.querySelectorAll('input[name=reason]')].map(i => {
            const d = i.getAttribute('aria-describedby');
            const el = d && document.getElementById(d);
            return { value: i.value, gloss: el ? el.textContent.trim() : '', shown: !!el && el.getBoundingClientRect().height > 0 };
        })"""
    )
    if len(rows) != 5:
        fail(f"{label}: {len(rows)} reasons on the report form, expected 5")
    for r in rows:
        if len(r["gloss"]) < 20 or not r["shown"]:
            fail(f"{label}: the {r['value']} reason has no visible gloss")
    if len({r["gloss"] for r in rows}) != len(rows):
        fail(f"{label}: two reasons share a gloss")



def fixture(*args):
    """Run tests/browser/fixtures.mjs (it makes members in known states through the real forms) and return its JSON line."""
    out = subprocess.run(["node", str(ROOT / "tests" / "browser" / "fixtures.mjs"), *args], capture_output=True, text=True, env={**os.environ, "BASE_URL": BASE}, cwd=str(ROOT))
    if out.returncode != 0:
        fail(f"fixtures {' '.join(args)}: {out.stderr.strip()[:300]}")
        return None
    return json.loads(out.stdout.strip().splitlines()[-1])


def session_state(cookie):
    host = BASE.split("//")[1].split(":")[0]
    return {"cookies": [{"name": "pv_session", "value": cookie, "domain": host, "path": "/", "httpOnly": True, "secure": True, "sameSite": "Lax", "expires": -1}], "origins": []}


def empty_scenarios(browser, states):
    """Empty states made on purpose, each at both widths: sand band, one button, axe. The home rail is emptied by pointing the default place
    at Fairbanks, AK for the length of the check and putting it back to Burlington, VT after."""
    if os.environ.get("PREVIEW_KEY"):  # the fixtures sign in as the admin and read the local database; neither exists on the preview
        print("  skip  empty states made on purpose (local only: they need the admin and the local database)")
        return
    fx = fixture("members")
    if not fx:
        return
    for vp in VIEWPORTS:
        ctx = new_context(browser, vp, session_state(fx["player"]))
        pg = ctx.new_page()
        check_page(pg, "dashboard tours empty", "/dashboard", vp)
        empty_state_checks(pg, f"dashboard tours empty @{vp}", r"No tours posted", r"^/dashboard/tours/new\?artist=\d+$")
        ctx.close()
        ctx = new_context(browser, vp)
        pg = ctx.new_page()
        check_page(pg, "profile dates empty", f"/a/{fx['artistSlug']}", vp)
        empty_state_checks(pg, f"profile dates empty @{vp}", r"No dates posted right now", r"^/passing-through$")
        ctx.close()
        ctx = new_context(browser, vp, session_state(fx["host"]))
        pg = ctx.new_page()
        check_page(pg, "alerts feed empty", "/dashboard/alerts", vp)
        empty_state_checks(pg, f"alerts feed empty @{vp}", r"No one is passing through yet", r"^/passing-through$")
        ctx.close()
        if states.get("admin"):
            ctx = new_context(browser, vp, states["admin"])
            pg = ctx.new_page()
            check_page(pg, "admin member empty lists", f"/admin/members/{fx['bareId']}", vp)
            for i, (title, href) in enumerate([(r"No one invited yet", r"^/admin/invites$"), (r"No profiles yet", r"^/admin/members$"), (r"No reports against them", r"^/admin/reports$"), (r"No reports filed", r"^/admin/reports$")]):
                empty_state_checks(pg, f"admin member empty list {i + 1} @{vp}", title, href, index=i)
            ctx.close()
    if not fixture("default-place", "Fairbanks, AK"):
        return
    try:
        for vp in VIEWPORTS:
            ctx = new_context(browser, vp)
            pg = ctx.new_page()
            check_page(pg, "home rail empty", "/", vp)
            empty_state_checks(pg, f"home rail empty @{vp}", r"No profiles within 100 miles of Fairbanks, AK yet", r"^/venues\?near=Fairbanks.*radius=250$")
            ctx.close()
    finally:
        fixture("default-place", "Burlington, VT")


def saved_checks(browser, states):
    """Saved artists and spaces (plan 6.14), signed in as the demo member at 1440 and 390: hearts on browse cards toggle in place,
    /saved shows both tabs with real cards and is axe clean, the heart sits in the phone Say hello bar, and with JavaScript off
    the heart is a plain form post that redirects back. Every save made here is removed again at the end."""
    for vp in VIEWPORTS:
        print(f"== saved @{vp}")
        ctx = new_context(browser, vp, states["demo"])
        pg = ctx.new_page()
        keys = {}
        for kind, path in (("artist", "/artists?radius=250"), ("venue", "/venues?radius=250")):
            go(pg, BASE + path)
            btn = pg.locator(f"button.heart-btn[data-heart^='{kind}:']").first
            if btn.count() == 0:
                fail(f"saved @{vp}: no heart on the {kind} cards")
                continue
            key = btn.get_attribute("data-heart")
            keys[kind] = key
            box = btn.bounding_box()
            if not box or box["width"] < 44 or box["height"] < 44:
                fail(f"saved @{vp}: {kind} card heart under 44 px: {box}")
            if btn.get_attribute("aria-pressed") != "false" or not (btn.get_attribute("aria-label") or "").startswith("Save "):
                fail(f"saved @{vp}: {kind} heart should start unpressed with a Save name")
            before = pg.url
            btn.click()
            pg.wait_for_function("(k) => document.querySelector(`button[data-heart='${k}']`).getAttribute('aria-pressed') === 'true'", arg=key)
            if pg.url != before:
                fail(f"saved @{vp}: the heart reloaded the page instead of toggling in place")
            if not (pg.locator(f"button[data-heart='{key}']").first.get_attribute("aria-label") or "").startswith("Remove "):
                fail(f"saved @{vp}: pressed heart name should start with Remove")
        if len(keys) < 2:
            ctx.close()
            continue
        check_page(pg, "saved artists", "/saved", vp)
        check_page(pg, "saved spaces", "/saved?tab=spaces", vp)
        for tab, kind in (("", "artist"), ("?tab=spaces", "venue")):
            go(pg, BASE + "/saved" + tab)
            if pg.locator(f".card-{kind}").count() < 1 or pg.locator(f".card-{kind} button.heart-btn[aria-pressed='true']").count() < 1:
                fail(f"saved @{vp}: /saved{tab} should list the saved {kind} as a card with a pressed heart")
        # the heart in the phone Say hello bar, next to Say hello
        go(pg, BASE + "/saved?tab=spaces")
        slug = re.search(r'href="/v/([a-z0-9-]+)"', pg.content()).group(1)
        check_page(pg, "saved venue profile", f"/v/{slug}", vp, shot=(vp == "390"))
        bar = pg.locator(".sticky-bar")
        if vp == "390":
            hb = bar.locator("button.heart-btn")
            if hb.count() != 1 or not hb.is_visible():
                fail("saved @390: no visible heart in the Say hello bar")
            else:
                hbox, sbox = hb.bounding_box(), bar.locator("a.btn").bounding_box()
                if hbox["width"] < 44 or hbox["height"] < 44:
                    fail(f"saved @390: bar heart under 44 px: {hbox}")
                if hbox["x"] + hbox["width"] > sbox["x"] + 0.5 or abs((hbox["y"] + hbox["height"] / 2) - (sbox["y"] + sbox["height"] / 2)) > 8:
                    fail(f"saved @390: bar heart is not beside Say hello: {hbox} {sbox}")
                if hb.get_attribute("aria-pressed") != "true":
                    fail("saved @390: the saved venue's bar heart should be pressed")
                run_inplace_checks(pg, "saved bar heart", vp, shot=False)
        else:
            if bar.is_visible():
                fail("saved @1440: the sticky bar should be hidden on desktop")
            if pg.locator(".hero-actions button.heart-btn").count() != 1 or not pg.locator(".hero-actions button.heart-btn").is_visible():
                fail("saved @1440: the profile hero should carry a visible heart")
        # remove everything this run saved, through the Saved page itself
        for tab in ("", "?tab=spaces"):
            for _ in range(5):
                go(pg, BASE + "/saved" + tab)
                if pg.locator("button.heart-btn").count() == 0:
                    break
                with pg.expect_navigation():
                    pg.locator("button.heart-btn").first.click()
        for tab, word in (("", "No saved artists yet"), ("?tab=spaces", "No saved spaces yet")):
            go(pg, BASE + "/saved" + tab)
            if word not in pg.inner_text("main"):
                fail(f"saved @{vp}: expected the empty state '{word}' after removing")
        check_page(pg, "saved empty", "/saved", vp)
        ctx.close()
    # without JavaScript the heart is a plain form post that redirects back to the page
    print("== saved no-js")
    local = "127.0.0.1" in BASE or "localhost" in BASE
    ctx = browser.new_context(viewport=VIEWPORTS["1440"], java_script_enabled=False, storage_state=states["demo"], extra_http_headers={"CF-Connecting-IP": fake_ip()} if local else {})
    pg = ctx.new_page()
    if os.environ.get("PREVIEW_KEY"):
        pg.goto(BASE + "/preview?key=" + os.environ["PREVIEW_KEY"])
    go(pg, BASE + "/venues?radius=250")
    btn = pg.locator("button.heart-btn").first
    key = btn.get_attribute("data-heart")
    with pg.expect_navigation():
        btn.click()
    if "/venues" not in pg.url or pg.locator(f"button[data-heart='{key}']").first.get_attribute("aria-pressed") != "true":
        fail(f"saved no-js: the heart should save and come back to the list pressed (at {pg.url})")
    with pg.expect_navigation():
        pg.locator(f"button[data-heart='{key}']").first.click()
    if pg.locator(f"button[data-heart='{key}']").first.get_attribute("aria-pressed") != "false":
        fail("saved no-js: the second press should remove the save")
    ctx.close()


def say_hello_bar(browser, vslug):
    """The Say hello bar and the trust line on artist and venue pages: visible on a phone, gone at desktop width, axe clean."""
    print("== say hello bar")
    for vp, want in (("390", True), ("1440", False)):
        ctx = new_context(browser, vp)
        pg = ctx.new_page()
        for path, hello in (("/a/juniper-hollow", "/signin?next=%2Fhello%2Fnew%3Fto%3Da%3Ajuniper-hollow"), (f"/v/{vslug}", f"/signin?next=%2Fhello%2Fnew%3Fto%3Dv%3A{vslug}")):
            check_page(pg, f"Say hello bar {path}", path, vp, shot=False)
            bar = pg.locator(".sticky-bar")
            if bar.count() != 1:
                fail(f"{path} @{vp}: expected one Say hello bar, found {bar.count()}")
                continue
            if bar.is_visible() != want:
                fail(f"{path} @{vp}: Say hello bar visible is {bar.is_visible()}, expected {want}")
            if want:
                if pg.get_attribute(".sticky-bar a.btn", "href") != hello:
                    fail(f"{path} @{vp}: bar does not point at the page's Say hello link")
                box = pg.evaluate("() => { const b = document.querySelector('.sticky-bar').getBoundingClientRect(); const f = document.querySelector('footer'); return { bottom: b.bottom, h: window.innerHeight, footerBelow: !f || f.getBoundingClientRect().top >= 0 }; }")
                if box["bottom"] > box["h"] + 0.5:
                    fail(f"{path} @{vp}: bar runs past the bottom of the screen: {box}")
            tl = pg.locator(".trust-line")
            if tl.count() != 1 or not tl.is_visible() or "Email verified" not in tl.inner_text() or "Member since" not in tl.inner_text():
                fail(f"{path} @{vp}: trust line missing or incomplete")
        ctx.close()


def behaviour(browser, states, aid, vid):
    """Things a person does: skip link, keyboard focus ring, menu on a phone, filters, click-to-load embed, no-JS browse."""
    print("== behaviour")
    ctx = new_context(browser, "390")
    pg = ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if our_error(m) else None)
    go(pg, BASE + "/")
    # mobile menu opens and links work
    pg.click("summary.menu-btn")
    if not pg.is_visible(".menu-panel a[href='/venues']"):
        fail("phone menu does not open")
    pg.click(".menu-panel a[href='/venues']")
    pg.wait_for_load_state("networkidle")
    if "/venues" not in pg.url:
        fail("phone menu link did not navigate")
    # filters sit behind the Filters chip on a phone (the sheet itself is checked in browse_sheet)
    if pg.is_visible("details.filters"):
        fail("filters should not sit open in the page on a phone")
    pg.click("a.fchip-filters")
    if not pg.is_visible("dialog.sheet[open] >> text=Kind of space"):
        fail("filters did not open in the sheet")
    pg.keyboard.press("Escape")
    # skip link is first tab stop and moves focus
    go(pg, BASE + "/artists")
    pg.keyboard.press("Tab")
    if pg.evaluate("document.activeElement.className") != "skip":
        fail("skip link is not the first tab stop")
    pg.keyboard.press("Enter")
    if pg.evaluate("document.activeElement.id") != "main":
        fail("skip link did not move focus to main")
    # focus ring is visible on links and buttons
    go(pg, BASE + "/signin")
    pg.focus("input[name=email]")
    ol = pg.evaluate("getComputedStyle(document.activeElement).outlineStyle + ' ' + getComputedStyle(document.activeElement).outlineWidth")
    if "none" in ol:
        fail(f"no visible focus style on the email field ({ol})")
    # tap targets: every button and link in the header and the main controls is at least 44px high
    go(pg, BASE + "/venues")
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
    go(pg, BASE + "/a/juniper-hollow")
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
    go(pg, BASE + "/venues")
    pg.click("summary.searchsum-line")
    pg.fill("#near", "")
    pg.type("#near", "Burlin", delay=30)
    pg.wait_for_timeout(700)
    opts = pg.evaluate("[...document.querySelectorAll('#place-options option')].map(o => o.value)")
    if "Burlington, VT" not in opts:
        fail(f"place autocomplete did not offer Burlington, VT: {opts[:4]}")
    ctx.close()

    # core browse and forms work with JavaScript off
    local = "127.0.0.1" in BASE or "localhost" in BASE
    ctx = browser.new_context(viewport=VIEWPORTS["1440"], java_script_enabled=False, extra_http_headers={"CF-Connecting-IP": fake_ip()} if local else {})
    pg = ctx.new_page()
    if os.environ.get("PREVIEW_KEY"):
        pg.goto(BASE + "/preview?key=" + os.environ["PREVIEW_KEY"])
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
    # Turnstile cannot run without JavaScript: the sign-in form says so, and a submit fails politely instead of signing anyone in
    pg.goto(BASE + "/signin", wait_until="load")
    if pg.locator(".cf-turnstile").count():
        if "needs JavaScript turned on" not in pg.inner_text("main"):
            fail("sign-in without JavaScript does not say it needs JavaScript")
        pg.fill("input[name=email]", f"nojs-signin-{int(time.time())}@example.test")
        pg.wait_for_timeout(2300)
        pg.click("main button[type=submit]")
        pg.wait_for_load_state("load")
        if "We could not check that you are a person" not in pg.inner_text("main") or pg.locator("[data-demo-link]").count():
            fail("sign-in without JavaScript should fail politely when Turnstile is on")
    ctx.close()


def ui_new_user(page, label):
    """A brand-new, welcomed account made through the real forms."""
    email = f"{label}-{int(time.time())}-{random.randint(1000, 9999)}@example.test"
    go(page, BASE + make_invite(page.context.browser))
    link = minted_link()
    if link:  # remote run: the form is behind Turnstile
        go(page, BASE + link)
    else:
        page.fill("input[name=email]", email)
        page.wait_for_timeout(2300)
        wait_turnstile(page)
        page.click("main button[type=submit]")
        page.wait_for_selector("[data-demo-link]")
        page.click("[data-demo-link]")
    page.wait_for_selector("text=One more click")
    page.click("text=Sign me in")
    page.wait_for_load_state("networkidle")
    page.fill("input[name=display_name]", "Photo Tester")
    page.check("input[name=adult]")
    page.click("main button[type=submit]")
    page.wait_for_load_state("networkidle")
    return email


def image_ok(page, locator):
    """True when the <img> has really decoded (naturalWidth > 0)."""
    locator.scroll_into_view_if_needed()
    try:
        page.wait_for_function("(el) => el.complete && el.naturalWidth > 0", arg=locator.element_handle(), timeout=8000)
        return True
    except Exception:
        return False


def find_card(page, path, name):
    """Open a browse list and page through it until the card with this name shows up (a used database has many profiles)."""
    for n in range(1, 12):
        go(page, BASE + path + ("" if n == 1 else f"&page={n}"))
        img = page.locator(f"article.card:has-text('{name}') img")
        card = page.locator(f"article.card:has-text('{name}')")
        if card.count():
            return card.first, img
        if not page.locator("a[rel=next]").count():
            break
    return None, None


def fill_artist_form(page, name, photo_path):
    go(page, BASE + "/dashboard/artists/new")
    page.fill("input[name=name]", name)
    page.fill("input[name=place]", "Montpelier, VT")
    page.click("label.choice:has(input[name=genres][value=Folk])")
    page.fill("textarea[name=bio]", "I play songs in kitchens and barns. A plain, honest bio with enough words to read like a person wrote it.")
    if photo_path:
        page.set_input_files("input[name=photo]", str(photo_path))


def real_photo_upload(browser, vp):
    """D4: a real JPEG goes through the actual form (browser shrinks it to WebP), then renders on the card and the profile."""
    global checked
    print(f"== real photo upload @{vp}")
    ctx = new_context(browser, vp)
    pg = ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if our_error(m) else None)
    ui_new_user(pg, "photo")
    name = f"Photo Check {vp}"
    fill_artist_form(pg, name, FIXTURES / "real-photo.jpg")
    try:
        pg.wait_for_function("() => document.querySelector('[data-photo-status]').textContent.startsWith('Ready')", timeout=10000)
    except Exception:
        fail(f"real photo @{vp}: the browser did not finish shrinking the photo (status: {pg.inner_text('[data-photo-status]')!r})")
    pg.click("main button[type=submit]:has-text('Create my profile')")
    pg.wait_for_load_state("networkidle")
    # a new profile saves Basics, then opens the next tab
    if not re.search(r"/dashboard/artists/\d+/edit\?tab=music", pg.url):
        fail(f"real photo @{vp}: profile was not created, landed on {pg.url}")
        ctx.close()
        return
    go(pg, BASE + "/dashboard")
    slug = re.search(r'href="/a/([a-z0-9-]+)"[^>]*>View public page', pg.content())
    slug = slug.group(1) if slug else None
    checked += 1
    if not slug:
        fail(f"real photo @{vp}: no public page link on the dashboard")
        ctx.close()
        return
    # the dashboard panel and the profile chip show the photo too
    panel_img = pg.locator(".panel-art img")
    if panel_img.count() == 0 or not image_ok(pg, panel_img.first):
        fail(f"real photo @{vp}: the dashboard panel does not show the photo")
    # browse card
    card_box, card = find_card(pg, "/artists?near=Montpelier%2C+VT&radius=10", name)
    if card_box is None:
        fail(f"real photo @{vp}: the new profile is not in the browse list")
    elif card.count() == 0:
        fail(f"real photo @{vp}: the card has no <img> (placeholder art instead of the photo)")
    elif not image_ok(pg, card.first):
        fail(f"real photo @{vp}: the card image did not render (naturalWidth 0)")
    else:
        src = card.first.get_attribute("src")
        if not re.fullmatch(r"/photo/[0-9a-f]{32}", src or ""):
            fail(f"real photo @{vp}: card image src is not a random key: {src}")
        card_box.scroll_into_view_if_needed()
        card_box.screenshot(path=str(SHOTS / f"artists-real-photo-card-{vp}.png"))
    # profile page
    check_page(pg, "profile real photo", f"/a/{slug}", vp)
    hero = pg.locator(".hero-art img")
    if hero.count() == 0 or not image_ok(pg, hero.first):
        fail(f"real photo @{vp}: the profile page image did not render")
    # a venue with a photo too
    go(pg, BASE + "/dashboard/venues/new")
    vname = f"Photo Parlor {vp}"
    pg.fill("input[name=name]", vname)
    pg.fill("input[name=place]", "Montpelier, VT")
    pg.fill("textarea[name=description]", "A front room with a rug and a dozen chairs. Neighbors who love quiet music and a kettle that is always on.")
    pg.set_input_files("input[name=photo]", str(FIXTURES / "real-photo.png"))
    try:
        pg.wait_for_function("() => document.querySelector('[data-photo-status]').textContent.length > 0", timeout=10000)
    except Exception:
        pass
    pg.wait_for_timeout(800)
    pg.click("main button[type=submit]:has-text('Create my venue')")
    pg.wait_for_load_state("networkidle")
    vbox, vcard = find_card(pg, "/venues?near=Montpelier%2C+VT&radius=10", vname)
    if vbox is None or vcard.count() == 0 or not image_ok(pg, vcard.first):
        fail(f"real photo @{vp}: the venue card photo did not render")
        ctx.close()
        return
    vlink = vbox.locator("a.card-link").first.get_attribute("href")
    go(pg, BASE + vlink)
    vhero = pg.locator("main .art-photo img")
    if vhero.count() == 0 or not image_ok(pg, vhero.first):
        fail(f"real photo @{vp}: the venue page photo did not render")
    if errs:
        fail(f"real photo @{vp}: console errors {errs[:3]}")
    print(f"  ok  real photo upload @{vp}" if not any(f.startswith(f"real photo @{vp}") for f in failures) else f"  --  real photo upload @{vp}")
    ctx.close()


def no_js_photo_upload(browser):
    """The same upload with JavaScript off: the raw JPEG reaches the server, which cleans it and serves it."""
    global checked
    print("== photo upload without JavaScript")
    # sign in with a JS-on context first, then reuse its cookies with JS off
    tmp = new_context(browser, "1440")
    tp = tmp.new_page()
    ui_new_user(tp, "nojs")
    state = tmp.storage_state()
    tmp.close()
    # reduced motion switches off smooth scrolling, which would otherwise make the submit button look "unstable" to a click
    local = "127.0.0.1" in BASE or "localhost" in BASE
    ctx = browser.new_context(viewport=VIEWPORTS["1440"], java_script_enabled=False, storage_state=state, reduced_motion="reduce", extra_http_headers={"CF-Connecting-IP": fake_ip()} if local else {})
    pg = ctx.new_page()
    if os.environ.get("PREVIEW_KEY"):
        pg.goto(BASE + "/preview?key=" + os.environ["PREVIEW_KEY"])
    name = "Photo Check NoJS"
    fill_artist_form_nojs(pg, name, FIXTURES / "real-photo.jpg")
    pg.click("main button[type=submit]:has-text('Create my profile')")
    pg.wait_for_load_state("load")
    checked += 1
    if "/dashboard" not in pg.url:
        fail(f"no-JS photo: profile was not created, landed on {pg.url}")
        ctx.close()
        return
    card_box, card = find_card(pg, "/artists?near=Montpelier%2C+VT&radius=10", name)
    if card_box is None or card.count() == 0:
        fail("no-JS photo: no <img> on the card")
    else:
        pg.wait_for_timeout(500)
        ok = pg.evaluate("(el) => el.complete && el.naturalWidth > 0", card.first.element_handle())
        if not ok:
            fail("no-JS photo: the raw JPEG does not render")
        else:
            print("  ok  photo upload without JavaScript")
    ctx.close()


def fill_artist_form_nojs(page, name, photo_path):
    page.goto(BASE + "/dashboard/artists/new", wait_until="load")
    page.fill("input[name=name]", name)
    page.fill("input[name=place]", "Montpelier, VT")
    page.click("label.choice:has(input[name=genres][value=Folk])")
    page.fill("textarea[name=bio]", "I play songs in kitchens and barns. A plain, honest bio with enough words to read like a person wrote it.")
    page.set_input_files("input[name=photo]", str(photo_path))


def editor_tabs(browser, states, vp, aid, vid):
    """The tabbed editors with JavaScript on: tab row, the live card preview beside the form (1440) or behind the Preview button (390),
    the public link that follows a new name, the Edit pill on the photo, and the #alerts hash landing on the Touring alerts tab.
    Every tab of an artist and a venue is also axe checked and screenshotted by the page list in main()."""
    global checked
    print(f"== editor tabs @{vp}")
    ctx = new_context(browser, vp, states["demo"])
    pg = ctx.new_page()
    errors = []
    pg.on("console", lambda m: errors.append(m.text) if our_error(m) else None)
    pg.on("pageerror", lambda e: errors.append(str(e)))
    for kind, id_, tabs in (("artists", aid, ARTIST_TABS), ("venues", vid, VENUE_TABS)):
        go(pg, BASE + f"/dashboard/{kind}/{id_}/edit")
        checked += 1
        # a phone shrinks the page to fit anything that sticks out sideways, which innerWidth then hides: it must equal the device width
        if pg.evaluate("window.innerWidth") != VIEWPORTS[vp]["width"]:
            fail(f"editor {kind} @{vp}: something sticks out sideways (innerWidth {pg.evaluate('window.innerWidth')})")
        names = [t.strip() for t in pg.locator(".editor-tabs .editor-tab").all_inner_texts()]
        if len(names) != len(tabs):
            fail(f"editor {kind} @{vp}: expected {len(tabs)} tabs, found {names}")
        if pg.locator(".editor-tabs [aria-current=page]").count() != 1:
            fail(f"editor {kind} @{vp}: exactly one tab should be current")
        # the tab row stays inside the viewport width (it scrolls sideways when it must)
        for t in tabs[1:]:
            pg.click(f".editor-tabs a[data-tab={t}]")
            pg.wait_for_load_state("load")
            if f"tab={t}" not in pg.url or pg.locator(f".editor-tabs a[data-tab={t}][aria-current=page]").count() != 1:
                fail(f"editor {kind} @{vp}: the {t} tab did not open ({pg.url})")
        go(pg, BASE + f"/dashboard/{kind}/{id_}/edit")
        form_box = pg.locator("form.editor-form").bounding_box()
        side = pg.locator("#editor-preview")
        toggle = pg.locator("[data-preview-toggle]")
        checked += 1
        if vp == "1440":
            sb = side.bounding_box()
            if not side.is_visible() or sb is None or sb["x"] < form_box["x"] + form_box["width"] - 1:
                fail(f"editor {kind} @1440: the card preview should sit to the right of the form")
            if toggle.is_visible():
                fail(f"editor {kind} @1440: the Preview button should be hidden on desktop")
        else:
            if side.is_visible():
                fail(f"editor {kind} @390: the preview should be folded behind the Preview button")
            if not toggle.is_visible() or toggle.inner_text().strip() != "Preview":
                fail(f"editor {kind} @390: no Preview button")
            else:
                toggle.click()
                pg.wait_for_timeout(150)
                if not side.is_visible() or toggle.get_attribute("aria-expanded") != "true":
                    fail(f"editor {kind} @390: the Preview button did not open the preview")
                else:
                    run_inplace_checks(pg, f"editor {kind} preview open", vp, shot=False)
                    pg.screenshot(path=str(SHOTS / f"editor-{kind}-preview-open-390.png"))
                toggle.click()
                if side.is_visible():
                    fail(f"editor {kind} @390: the Preview button did not close the preview")
    # a saved profile's link never changes: typing a new name shows that the link stays, and the original name hides the note again
    for kind, id_ in (("artists", aid), ("venues", vid)):
        go(pg, BASE + f"/dashboard/{kind}/{id_}/edit")
        checked += 1
        note = pg.locator("[data-slug-kept] > span")
        saved_slug = pg.inner_text("[data-slug-saved]")
        original = pg.input_value("input[name=name]")
        if note.is_visible():
            fail(f"editor {kind} @{vp}: the kept link note shows before any typing")
        pg.fill("input[name=name]", "Renamed Profile Here")
        if not note.is_visible() or "keeps this link" not in note.inner_text():
            fail(f"editor {kind} @{vp}: typing a new name did not say the public link stays")
        if pg.inner_text("[data-slug-saved]") != saved_slug:
            fail(f"editor {kind} @{vp}: a saved profile's public link changed while typing")
        pg.fill("input[name=name]", original)
        if note.is_visible():
            fail(f"editor {kind} @{vp}: the kept link note stayed after the original name came back")
    # the live preview follows the typing, and so does the public link of a new profile
    go(pg, BASE + "/dashboard/artists/new")
    checked += 1
    pg.fill("input[name=name]", "Jazz Hands Trio")
    if pg.inner_text("[data-slug-out]") != "jazz-hands-trio":
        fail(f"editor new artist @{vp}: the public link did not follow the name ({pg.inner_text('[data-slug-out]')!r})")
    if pg.locator("[data-preview] .card-title").inner_text().strip() != "Jazz Hands Trio":
        fail(f"editor new artist @{vp}: the card preview did not follow the name")
    if pg.locator(".editor-tab.is-locked").count() != 3:
        fail(f"editor new artist @{vp}: the other three tabs should be locked until the basics are saved")
    pill = pg.locator(".edit-pill")
    if not pill.is_visible() or "Edit" not in pill.inner_text():
        fail(f"editor new artist @{vp}: no Edit pill on the photo")
    else:
        fb, pb = pg.locator(".photo-edit-frame").bounding_box(), pill.bounding_box()
        if not (fb["x"] <= pb["x"] and pb["x"] + pb["width"] <= fb["x"] + fb["width"] + 1 and fb["y"] <= pb["y"] and pb["y"] + pb["height"] <= fb["y"] + fb["height"] + 1):
            fail(f"editor new artist @{vp}: the Edit pill is not on the photo")
    if vp == "390":
        pg.locator("[data-preview-toggle]").click()
    pg.screenshot(path=str(SHOTS / f"editor-new-artist-typed-{vp}.png"), full_page=True)
    # an old #alerts link lands on the Touring alerts tab
    go(pg, BASE + f"/dashboard/venues/{vid}/edit#alerts")
    pg.wait_for_url(re.compile(r"tab=alerts"), timeout=4000)
    checked += 1
    if pg.locator("#alerts input[name=alerts_on]").count() != 1:
        fail(f"editor venue @{vp}: #alerts did not land on the Touring alerts tab")
    if errors:
        fail(f"editor tabs @{vp}: console errors {errors[:3]}")
    print(f"  ok  editor tabs @{vp}" if not any(f.startswith(f"editor") and f"@{vp}" in f for f in failures) else f"  --  editor tabs @{vp}")
    ctx.close()


def editor_tabs_no_js(browser, states, vid):
    """With JavaScript off every tab is still a page: the Touring alerts tab opens from its link and the form on it saves."""
    global checked
    print("== editor tabs without JavaScript")
    local = "127.0.0.1" in BASE or "localhost" in BASE
    ctx = browser.new_context(viewport=VIEWPORTS["1440"], java_script_enabled=False, storage_state=states["demo"], reduced_motion="reduce", extra_http_headers={"CF-Connecting-IP": fake_ip()} if local else {})
    pg = ctx.new_page()
    if os.environ.get("PREVIEW_KEY"):
        pg.goto(BASE + "/preview?key=" + os.environ["PREVIEW_KEY"])
    pg.goto(BASE + f"/dashboard?profile=v:{vid}", wait_until="load")
    checked += 1
    link = pg.locator(f"a[href='/dashboard/venues/{vid}/edit?tab=alerts']")
    if link.count() == 0:
        print("    (no alerts link on this dashboard panel; opening the tab directly)")
        pg.goto(BASE + f"/dashboard/venues/{vid}/edit?tab=alerts", wait_until="load")
    else:
        link.first.click()
        pg.wait_for_load_state("load")
    if "tab=alerts" not in pg.url or pg.locator("#alerts input[name=alerts_on]").count() != 1:
        fail(f"editor no-JS: the alerts link did not open the Touring alerts tab ({pg.url})")
    if not pg.locator("#editor-preview").is_visible():
        fail("editor no-JS: the saved-state preview should show without JavaScript")
    pg.click("main button[type=submit]:has-text('Save changes')")
    pg.wait_for_load_state("load")
    if "notice=saved" not in pg.url or "tab=alerts" not in pg.url:
        fail(f"editor no-JS: saving the alerts tab did not come back to it ({pg.url})")
    else:
        print("  ok  editor tabs without JavaScript")
    ctx.close()


def initials_fit(browser, states):
    """D3: the letters of every placeholder tile sit inside the tile, at every rendered size and both widths."""
    global checked
    print("== placeholder initials fit")
    for vp in VIEWPORTS:
        ctx = new_context(browser, vp, states["demo"])
        pg = ctx.new_page()
        for path in ("/dashboard", "/dashboard?profile=v:1", "/artists", "/dashboard/alerts", "/passing-through", "/"):
            go(pg, BASE + path)
            out = pg.evaluate(
                """() => [...document.querySelectorAll('.art-a')].filter(a => a.offsetParent !== null).map(a => {
                    const t = a.querySelector('text.art-initials'); const box = a.getBoundingClientRect();
                    if (!t) return {bad: 'no <text> initials in a placeholder tile'};
                    const r = t.getBoundingClientRect();
                    const pad = 1;
                    const inside = r.left >= box.left + pad && r.right <= box.right - pad && r.top >= box.top + pad && r.bottom <= box.bottom - pad;
                    // circular avatars clip to the circle, so the far corners of the letters must be inside it too
                    const round = a.closest('.avatar-art');
                    let inCircle = true;
                    if (round) { const cx = box.left + box.width / 2, cy = box.top + box.height / 2, rad = Math.min(box.width, box.height) / 2; inCircle = [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].every(([x, y]) => Math.hypot(x - cx, y - cy) <= rad); }
                    return inside && inCircle ? null : {bad: 'letters spill out', w: Math.round(box.width), text: t.textContent, tile: [Math.round(box.width), Math.round(box.height)], letters: [Math.round(r.width), Math.round(r.height)]};
                }).filter(Boolean)"""
            )
            checked += 1
            if out:
                fail(f"initials @{vp} {path}: {out[:3]}")
        ctx.close()
    print("  ok  initials fit" if not any(f.startswith("initials") for f in failures) else "  --  initials")


def tab_bar_checks(browser, states, vslug):
    """Signed-in navigation: the phone tab bar (visible and in view at 390, hidden at 1440, axe clean, above the Say hello bar)
    and the desktop Me menu (opens with a click, axe clean)."""
    print("== tab bar and Me menu")
    in_view = """() => { const r = document.querySelector('nav.tabbar').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: window.innerHeight, height: r.height }; }"""
    # phone, signed in
    ctx = new_context(browser, "390", states["demo"])
    pg = ctx.new_page()
    go(pg, BASE + "/dashboard")
    if not pg.is_visible("nav.tabbar[aria-label='You']"):
        fail("tab bar not visible at 390")
    else:
        b = pg.evaluate(in_view)
        if b["bottom"] > b["h"] + 0.5 or b["top"] < 0 or b["height"] < 44:
            fail(f"tab bar not in view at 390: {b}")
        if pg.locator("nav.tabbar a.tab").count() < 4:
            fail("tab bar has fewer than four tabs")
        if pg.locator("nav.tabbar a[aria-current='page']").count() != 1:
            fail("tab bar should mark exactly one current tab on /dashboard")
        pg.screenshot(path=str(SHOTS / "tabbar-dashboard-390.png"))
        run_inplace_checks(pg, "tab bar signed in", "390", shot=False)
        # the Me panel opens above the bar, stays in view and is axe clean
        pg.click("nav.tabbar summary.me-summary")
        if not pg.is_visible("nav.tabbar .me-panel a[href='/invites']"):
            fail("tab bar Me panel did not open")
        else:
            pb = pg.evaluate("() => { const r = document.querySelector('nav.tabbar .me-panel').getBoundingClientRect(); const t = document.querySelector('nav.tabbar').getBoundingClientRect(); return { bottom: r.bottom, top: r.top, tabTop: t.top, w: window.innerWidth, right: r.right, left: r.left }; }")
            if pb["bottom"] > pb["tabTop"] + 0.5 or pb["top"] < 0 or pb["left"] < 0 or pb["right"] > pb["w"]:
                fail(f"Me panel not clear above the bar: {pb}")
            pg.screenshot(path=str(SHOTS / "tabbar-me-open-390.png"))
            run_inplace_checks(pg, "tab bar Me panel open", "390", shot=False)
            pg.keyboard.press("Escape")
            if pg.evaluate("document.querySelector('nav.tabbar details').open"):
                fail("Escape did not close the Me panel")
    # the profile page's Say hello bar must sit above the tab bar, both visible
    go(pg, BASE + "/venues?radius=250")
    slugs = re.findall(r'href="/v/([a-z0-9-]+)"', pg.content())
    found = False
    for sl in slugs[:8]:  # skip the member's own venues: owners get no Say hello bar
        go(pg, BASE + f"/v/{sl}")
        if pg.locator(".sticky-bar").count():
            found = True
            sb = pg.evaluate("() => { const a = document.querySelector('.sticky-bar').getBoundingClientRect(); const t = document.querySelector('nav.tabbar').getBoundingClientRect(); return { aBottom: a.bottom, tTop: t.top, aTop: a.top, h: window.innerHeight }; }")
            if sb["aBottom"] > sb["tTop"] + 0.5 or sb["aTop"] < 0 or not pg.is_visible(".sticky-bar .btn"):
                fail(f"Say hello bar sits under the tab bar: {sb}")
            pg.screenshot(path=str(SHOTS / "tabbar-profile-390.png"))
            break
    if not found:
        fail("no profile with a Say hello bar found to check against the tab bar")
    ctx.close()
    # desktop, signed in
    ctx = new_context(browser, "1440", states["demo"])
    pg = ctx.new_page()
    go(pg, BASE + "/dashboard")
    if pg.is_visible("nav.tabbar"):
        fail("tab bar should be hidden at 1440")
    pg.click("header details.me-menu-desktop summary")
    if not pg.is_visible("header .me-panel a[href='/invites']") or not pg.is_visible("header .me-panel button:has-text('Sign out')"):
        fail("desktop Me menu did not open with Invites and Sign out")
    run_inplace_checks(pg, "desktop Me menu open", "1440", shot=False)
    pg.screenshot(path=str(SHOTS / "desktop-me-menu-1440.png"))
    pg.keyboard.press("Escape")
    if pg.evaluate("document.querySelector('details.me-menu-desktop').open"):
        fail("Escape did not close the desktop Me menu")
    ctx.close()
    ctx = new_context(browser, "1440")
    pg = ctx.new_page()
    go(pg, BASE + "/")
    if pg.locator("nav.tabbar, details[data-me]").count():
        fail("signed out visitor sees the member navigation")
    ctx.close()


def browse_sheet(browser):
    """Browse on a phone: the one-line search summary, the quick chips, the filters in a bottom sheet (a real dialog: focus in, Escape out,
    focus back), the count on the sheet button, and the passing through date pills. axe runs with the sheet open."""
    print("== browse sheet @390")
    ctx = new_context(browser, "390")
    pg = ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if our_error(m) else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))

    def button_count():
        t = pg.inner_text("dialog.sheet [data-show-button]").strip()
        m = re.match(r"^Show (\d+) (venues?|artists?|stops?)$", t)
        if m:
            return int(m.group(1)), t
        return (0, t) if re.match(r"^No (venues|artists|stops) match$", t) else (None, t)

    def api_count(kind):
        return pg.evaluate(
            """async (kind) => { const f = document.querySelector('form[data-browse]'); const qs = new URLSearchParams(new FormData(f)); qs.set('kind', kind);
                const r = await fetch('/api/count?' + qs); return (await r.json()).count; }""",
            kind,
        )

    for kind, path in (("venues", "/venues?near=Burlington%2C+VT&radius=250"), ("artists", "/artists?near=Burlington%2C+VT&radius=250")):
        go(pg, BASE + path)
        # summary line: one line, closed, opens the editor
        line = pg.locator("summary.searchsum-line")
        if not line.is_visible() or not re.search(r"near Burlington, VT\s*. 250 mi", line.inner_text()):
            fail(f"{kind}: search summary line missing or wrong: {line.inner_text() if line.count() else None}")
        if pg.is_visible("#near"):
            fail(f"{kind}: place editor should be folded away on a phone")
        line.click()
        if not pg.is_visible("#near") or not pg.is_visible("#radius"):
            fail(f"{kind}: summary did not open the place and radius editor")
        run_inplace_checks(pg, f"{kind} search editor open", "390", shot=False)
        line.click()
        # chips: one scrolling row, every chip at least 44px high, none filled yet
        chips = pg.locator("ul.fchips a.fchip")
        if chips.count() < 4:
            fail(f"{kind}: expected at least four chips, found {chips.count()}")
        low = pg.evaluate("() => [...document.querySelectorAll('ul.fchips a.fchip')].map(e => Math.round(e.getBoundingClientRect().height)).filter(h => h < 44)")
        if low:
            fail(f"{kind}: chips under 44px high: {low}")
        row = pg.evaluate("() => { const r = document.querySelector('ul.fchips'); return { sw: r.scrollWidth, cw: r.clientWidth, ox: getComputedStyle(r).overflowX }; }")
        if row["ox"] != "auto":
            fail(f"{kind}: chip row should scroll sideways ({row})")
        if pg.locator("ul.fchips a.fchip.is-on").count():
            fail(f"{kind}: a chip is filled with no filter set")
        # a toggle chip filters by link, fills, and keeps its place
        pg.click("ul.fchips a.fchip:has-text('All ages')")
        pg.wait_for_load_state("load")
        if "all_ages=1" not in pg.url:
            fail(f"{kind}: All ages chip did not set the filter ({pg.url})")
        on = pg.locator("ul.fchips a.fchip.is-on:has-text('All ages')")
        if on.count() != 1 or on.get_attribute("aria-current") != "true":
            fail(f"{kind}: All ages chip is not filled and flagged while its filter is set")
        pg.screenshot(path=str(SHOTS / f"browse-{kind}-chips-390.png"))
        # the sheet
        trigger = pg.locator("a.fchip-filters")
        trigger.focus()
        trigger.click()
        pg.wait_for_selector("dialog.sheet[open]")
        inside = pg.evaluate("() => { const d = document.querySelector('dialog.sheet'); return d.contains(document.activeElement) && d.getAttribute('aria-labelledby') === 'sheet-title' && !!document.getElementById('sheet-title'); }")
        if not inside:
            fail(f"{kind}: focus did not move into the labelled sheet")
        n0, t0 = button_count()
        if n0 is None:
            fail(f"{kind}: sheet button does not state a count: {t0!r}")
        elif n0 != api_count(kind):
            fail(f"{kind}: sheet button says {t0!r} but the count endpoint says {api_count(kind)}")
        sheet_box = pg.evaluate("() => { const r = document.querySelector('dialog.sheet').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: window.innerHeight, w: window.innerWidth }; }")
        if abs(sheet_box["bottom"] - sheet_box["h"]) > 1 or sheet_box["left"] > 1 or sheet_box["right"] < sheet_box["w"] - 1:
            fail(f"{kind}: sheet is not docked to the bottom of the phone: {sheet_box}")
        pg.screenshot(path=str(SHOTS / f"browse-{kind}-sheet-390.png"))
        run_inplace_checks(pg, f"{kind} browse sheet open", "390", shot=False)
        # the count follows the filters, and matches the endpoint for what is now checked
        first_genre = pg.locator("dialog.sheet #fg-genre input").first
        first_genre.check(force=True)
        pg.wait_for_timeout(700)
        n1, t1 = button_count()
        if n1 is None or n1 != api_count(kind):
            fail(f"{kind}: after a genre the sheet button says {t1!r}, the endpoint says {api_count(kind)}")
        if n0 is not None and n1 is not None and n1 > n0:
            fail(f"{kind}: adding a genre filter cannot add results ({n0} -> {n1})")
        # Escape closes and focus returns to the chip that opened it
        pg.keyboard.press("Escape")
        if pg.locator("dialog.sheet[open]").count():
            fail(f"{kind}: Escape did not close the sheet")
        if not pg.evaluate("() => document.activeElement && document.activeElement.classList.contains('fchip-filters')"):
            fail(f"{kind}: focus did not return to the Filters chip")
        # a group chip opens the sheet at its group
        pg.click("ul.fchips a.fchip:has-text('Genre')")
        pg.wait_for_selector("dialog.sheet[open]")
        if not pg.evaluate("() => document.querySelector('#fg-genre').contains(document.activeElement)"):
            fail(f"{kind}: the Genre chip did not put focus in the genre group")
        # Show N: submit from the sheet; the page lists the same number
        want, _ = button_count()
        pg.click("dialog.sheet [data-show-button]")
        pg.wait_for_load_state("load")
        if want:
            m = re.search(r"(\d+)\s+(?:spaces?|artists?)\s+within", pg.inner_text(".result-count"))
            if not m or int(m.group(1)) != want:
                fail(f"{kind}: sheet said {want}, the page says {pg.inner_text('.result-count')!r}")
        if "genre=" not in pg.url:
            fail(f"{kind}: the genre picked in the sheet did not reach the URL ({pg.url})")
        if pg.locator("ul.fchips a.fchip.is-on:has-text('Genre')").count() != 1:
            fail(f"{kind}: the Genre chip is not filled after a genre was chosen")
    # artists: the Medium chip opens the sheet at its group, choosing one keeps the count honest, and the chip fills
    go(pg, BASE + "/artists?near=Burlington%2C+VT&radius=250")
    pg.click("ul.fchips a.fchip:has-text('Medium')")
    pg.wait_for_selector("dialog.sheet[open]")
    if not pg.evaluate("() => document.querySelector('#fg-medium').contains(document.activeElement)"):
        fail("artists: the Medium chip did not put focus in the medium group")
    pg.locator("dialog.sheet #fg-medium input[value=comedy]").check(force=True)
    pg.wait_for_timeout(700)
    nm, tm = button_count()
    if nm is None or nm != api_count("artists"):
        fail(f"artists: after choosing Comedy the sheet button says {tm!r}, the endpoint says {api_count('artists')}")
    run_inplace_checks(pg, "artists medium sheet open", "390", shot=False)
    pg.click("dialog.sheet [data-show-button]")
    pg.wait_for_load_state("load")
    if "medium=comedy" not in pg.url:
        fail(f"artists: the medium picked in the sheet did not reach the URL ({pg.url})")
    if pg.locator("ul.fchips a.fchip.is-on:has-text('Comedy')").count() != 1:
        fail("artists: the Medium chip is not filled and named after Comedy")
    if nm:
        m = re.search(r"(\d+)\s+artists?\s+within", pg.inner_text(".result-count"))
        if not m or int(m.group(1)) != nm:
            fail(f"artists: medium sheet said {nm}, the page says {pg.inner_text('.result-count')!r}")
    if pg.locator("article.card-artist ul[aria-label=Medium] li:has-text('Comedy')").count() != nm:
        fail("artists: every card in a Comedy search should carry the Comedy chip")
    pg.screenshot(path=str(SHOTS / "browse-artists-medium-390.png"))
    # a zero result reads sensibly and stops the button
    go(pg, BASE + "/venues?near=Fairbanks%2C+AK&radius=10")
    pg.click("a.fchip-filters")
    pg.wait_for_selector("dialog.sheet[open]")
    pg.wait_for_timeout(300)
    zt = pg.inner_text("dialog.sheet [data-show-button]").strip()
    if zt != "No venues match" or not pg.is_disabled("dialog.sheet [data-show-button]"):
        fail(f"zero results: unexpected sheet button {zt!r}")
    pg.keyboard.press("Escape")
    # passing through: the presets come first
    go(pg, BASE + "/passing-through?near=Burlington%2C+VT&radius=250")
    names = [t.strip() for t in pg.locator("ul.fchips a.fchip").all_inner_texts()]
    if names[:4] != ["Filters", "This weekend", "Next 30 days", "Pick dates"]:
        fail(f"passing through: pills out of order: {names}")
    pg.click("ul.fchips a.fchip:has-text('This weekend')")
    pg.wait_for_load_state("load")
    if "from=" not in pg.url or "to=" not in pg.url or pg.locator("ul.fchips a.fchip.is-on:has-text('This weekend')").count() != 1:
        fail(f"passing through: This weekend did not set and show the window ({pg.url})")
    pg.click("ul.fchips a.fchip:has-text('Pick dates')")
    pg.wait_for_selector("dialog.sheet[open]")
    if not pg.evaluate("() => document.querySelector('#fg-dates').contains(document.activeElement)"):
        fail("passing through: Pick dates did not put focus in the date window")
    run_inplace_checks(pg, "passing through sheet open", "390", shot=False)
    pg.screenshot(path=str(SHOTS / "browse-passing-sheet-390.png"))
    pg.keyboard.press("Escape")
    for e in errs:
        fail(f"browse sheet: console error: {e[:200]}")
    ctx.close()
    # desktop keeps the side form: no sheet, no Filters chip; the summary line shows and opens the place editor
    ctx = new_context(browser, "1440")
    pg = ctx.new_page()
    go(pg, BASE + "/venues?near=Burlington%2C+VT&radius=250")
    if pg.locator("dialog.sheet").count() and pg.locator("dialog.sheet[open]").count():
        fail("desktop: sheet should not be open")
    if pg.is_visible("a.fchip-filters"):
        fail("desktop: the Filters chip should be hidden (the side form is always shown)")
    if not pg.is_visible("details.filters .filters-body"):
        fail("desktop: the side form should be visible")
    line = pg.locator("summary.searchsum-line")
    if not line.is_visible() or not re.search(r"near Burlington, VT\s*. 250 mi", line.inner_text()):
        fail("desktop: the one-line search summary should show")
    if pg.is_visible("#near"):
        fail("desktop: the place editor should be folded under the summary line")
    line.click()
    if not pg.is_visible("#near") or not pg.is_visible("#radius"):
        fail("desktop: the summary line did not open the place and radius editor")
    run_inplace_checks(pg, "desktop search editor open", "1440", shot=False)
    ctx.close()


MAP_PAGES = (("venues", "/venues?near=Burlington%2C+VT&radius=100"), ("artists", "/artists?near=Burlington%2C+VT&radius=250"),
             ("passing", "/passing-through?near=Burlington%2C+VT&radius=250"))


def browse_map(browser, states):
    """The browse map (plan 6.11a). At 1440 the list sits left and the map right, with no pill. At 390 the list shows first and the
    floating Map pill switches to the map and back (with the script, and as a plain link without it). A tapped circle shows its town,
    count and a search link; the keyboard follows the link directly; the map can be skipped. axe runs on each view."""
    print("== browse map")
    box = "(s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; }"
    # desktop: list left, map right
    ctx = new_context(browser, "1440")
    pg = ctx.new_page()
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if our_error(m) else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    for kind, path in MAP_PAGES:
        go(pg, BASE + path)
        lst, mp = pg.evaluate(box, "#results-list"), pg.evaluate(box, ".map-frame")
        if not mp or mp["w"] < 300 or mp["h"] < 300:
            fail(f"map {kind} @1440: the map is missing or too small: {mp}")
        elif not lst or lst["right"] > mp["left"] + 1:
            fail(f"map {kind} @1440: the list should sit left of the map ({lst}, {mp})")
        if pg.is_visible("[data-map-toggle]"):
            fail(f"map {kind} @1440: the Map pill should be hidden on desktop")
        n = pg.locator(".map-town").count()
        if n < 1:
            fail(f"map {kind} @1440: no town circles")
        total = int(re.match(r"(\d+)", pg.inner_text(".result-count")).group(1))
        held = sum(int(re.match(r"(\d+)", c).group(1)) for c in pg.locator(".map-town").evaluate_all("els => els.map(e => e.getAttribute('data-count'))"))
        if held != total:
            fail(f"map {kind} @1440: the circles hold {held}, the list says {total}")
        run_inplace_checks(pg, f"browse map {kind}", "1440")
    # keyboard: the skip link shows on focus and jumps past the map; Enter on a circle follows its link
    go(pg, BASE + MAP_PAGES[0][1])
    pg.focus(".skip-map")
    sk = pg.evaluate(box, ".skip-map")
    if not sk or sk["w"] < 40:
        fail(f"map @1440: the skip link does not show when focused: {sk}")
    pg.keyboard.press("Enter")
    if not pg.evaluate("() => document.activeElement && document.activeElement.id === 'after-map'"):
        fail("map @1440: Skip the map did not move focus past the map")
    first = pg.locator(".map-town").last
    want = first.get_attribute("href")
    first.focus()
    with pg.expect_navigation():
        pg.keyboard.press("Enter")
    if not pg.url.endswith(want.replace("&amp;", "&")):
        fail(f"map @1440: Enter on a circle should follow its link {want}, got {pg.url}")
    for e in errs:
        fail(f"browse map @1440: console error: {e[:200]}")
    ctx.close()

    # phone: list first, the pill switches
    for who in (None, "demo"):
        ctx = new_context(browser, "390", states.get(who) if who else None)
        pg = ctx.new_page()
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if our_error(m) else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        label = "signed in" if who else "signed out"
        for kind, path in MAP_PAGES:
            go(pg, BASE + path)
            if not pg.is_visible("#results-list") or pg.is_visible(".map-panel"):
                fail(f"map {kind} @390 {label}: the list should show first, without the map")
            pill = pg.locator("[data-map-toggle]")
            if not pill.is_visible() or pill.inner_text().strip() != "Map":
                fail(f"map {kind} @390 {label}: the floating Map pill is missing")
                continue
            pb = pg.evaluate(box, "[data-map-toggle]")
            vh = pg.evaluate("() => window.innerHeight")
            if pb["bottom"] > vh or pb["h"] < 44:
                fail(f"map {kind} @390 {label}: the pill is not in view or under 44 px: {pb}")
            if who and pg.locator("nav.tabbar").count():
                tb = pg.evaluate(box, "nav.tabbar")
                if pb["bottom"] > tb["top"] + 0.5:
                    fail(f"map {kind} @390: the pill sits under the tab bar ({pb}, {tb})")
            pill.click()
            pg.wait_for_timeout(150)
            if not pg.is_visible(".map-panel") or pg.is_visible("#results-list"):
                fail(f"map {kind} @390 {label}: the pill did not switch to the map")
            if "view=map" not in pg.url or pill.inner_text().strip() != "List":
                fail(f"map {kind} @390 {label}: after switching the URL should say view=map and the pill List ({pg.url}, {pill.inner_text()!r})")
            if who is None:
                run_inplace_checks(pg, f"browse map {kind} phone", "390")
                # a tap shows the town, its count and a link that searches near it
                town = pg.locator(".map-town").last  # drawn last, so never under another circle
                href = town.get_attribute("href")
                town.click()
                pg.wait_for_timeout(100)
                if not pg.is_visible("[data-map-callout]"):
                    fail(f"map {kind} @390: a tap on a circle did not show its town")
                else:
                    t = pg.inner_text("[data-map-callout]")
                    if town.get_attribute("data-town") not in t or town.get_attribute("data-count") not in t:
                        fail(f"map {kind} @390: the callout does not name the town and count: {t!r}")
                    if pg.locator(".map-callout-link").get_attribute("href") != href:
                        fail(f"map {kind} @390: the callout link is not the town's search")
                    cb, fb = pg.evaluate(box, "[data-map-callout]"), pg.evaluate(box, ".map-frame")
                    if cb["left"] < fb["left"] - 1 or cb["right"] > fb["right"] + 1:
                        fail(f"map {kind} @390: the callout spills out of the map ({cb}, {fb})")
                    run_inplace_checks(pg, f"browse map {kind} callout", "390", shot=(kind == "venues"))
                    pg.keyboard.press("Escape")
                    if pg.is_visible("[data-map-callout]"):
                        fail(f"map {kind} @390: Escape did not close the callout")
            pill.click()
            pg.wait_for_timeout(150)
            if not pg.is_visible("#results-list") or pg.is_visible(".map-panel") or "view=map" in pg.url:
                fail(f"map {kind} @390 {label}: the pill did not switch back to the list ({pg.url})")
        for e in errs:
            fail(f"browse map @390 {label}: console error: {e[:200]}")
        ctx.close()

    # no script: the pill is a link to view=map, and the circles are links
    ctx = browser.new_context(viewport=VIEWPORTS["390"], java_script_enabled=False, is_mobile=True)
    key = os.environ.get("PREVIEW_KEY")
    pg = ctx.new_page()
    if key:
        pg.goto(BASE + "/preview?key=" + key)
    go(pg, BASE + MAP_PAGES[0][1])
    pg.click("[data-map-toggle]")
    pg.wait_for_load_state("load")
    if "view=map" not in pg.url or not pg.is_visible(".map-panel") or pg.is_visible("#results-list"):
        fail(f"map no-JS @390: the pill link did not show the map ({pg.url})")
    pg.screenshot(path=str(SHOTS / "browse-map-nojs-390.png"))
    with pg.expect_navigation():
        pg.locator(".map-town").last.click()
    if "radius=" not in pg.url or "view=map" in pg.url:
        fail(f"map no-JS @390: a circle should link to a search near its town ({pg.url})")
    ctx.close()


def finish():
    print(f"\n{checked} page checks, {len(failures)} failure(s)")
    for f in failures:
        print(" -", f)
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
