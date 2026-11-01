from playwright.sync_api import sync_playwright
OUT="/home/mike/Documents/projects/pocket-venues/research/shots"
T=[("bandcamp","artist","https://khruangbin.bandcamp.com/music"),
   ("bandcamp","album","https://khruangbin.bandcamp.com/album/mordechai"),
   ("dice","browse","https://dice.fm/browse"),
   ("dice","event","https://dice.fm/event/6a362c531ed9890001d0177f")]
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
MUA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
with sync_playwright() as p:
    b=p.chromium.launch()
    for n,v,u in T:
        for tag,vp,mob in (("desktop",{"width":1440,"height":900},False),("mobile",{"width":390,"height":844},True)):
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); r=pg.goto(u,wait_until="domcontentloaded",timeout=30000); pg.wait_for_timeout(3500)
                for sel in ["button:has-text('Accept necessary only')","button:has-text('Deny all')","button:has-text('Accept all')"]:
                    try: pg.locator(sel).first.click(timeout=1500); break
                    except: pass
                pg.wait_for_timeout(1000); pg.evaluate("window.scrollTo(0,0)")
                pg.screenshot(path=f"{OUT}/{n}-{v}-{tag}.png"); print(n,v,tag,r.status,flush=True); ctx.close()
            except Exception as e: print(n,v,tag,"ERR",str(e)[:80],flush=True)
    b.close()
