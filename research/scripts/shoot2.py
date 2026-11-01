from playwright.sync_api import sync_playwright
OUT="/home/mike/Documents/projects/pocket-venues/research/shots"
T=[
("groupmuse","event","https://www.groupmuse.com/events/17101-cozy-evening-with-gretchen-yanover-on-electric-cello"),
("groupmuse","host","https://www.groupmuse.com/host"),
("groupmuse","calendar","https://www.groupmuse.com/calendar"),
("songkick","metro","https://www.songkick.com/metro-areas/nearby"),
("songkick","artist","https://www.songkick.com/artists/10235704-sophia-stel"),
("dice","event","https://dice.fm/event/6a362c531ed9890001d0177f"),
("dice","browse","https://dice.fm/browse"),
("hipcamp","listing","https://www.hipcamp.com/en-US/land/new-jersey-paradise-valley-homestead-lz9h9kpj"),
("hipcamp","host","https://www.hipcamp.com/en-US/host"),
("sofar","vermont","https://www.sofarsounds.com/cities/vermont"),
("sofar","artist","https://www.sofarsounds.com/artists/olivia-dean"),
("bandcamp","artist","https://khruangbin.bandcamp.com/"),
("bandcamp","album","https://khruangbin.bandcamp.com/album/mordechai"),
("concertsinyourhome","org","https://concertsinyourhome.org/"),
("concertsinyourhome","houseconcerts","https://concertsinyourhome.org/house-concerts/"),
("airbnb","listing","https://www.airbnb.com/rooms/20669368"),
("bandsintown","artists","https://artists.bandsintown.com/"),
]
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
MUA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
with sync_playwright() as p:
    b=p.chromium.launch()
    for n,v,u in T:
        for tag,vp,mob in (("desktop",{"width":1440,"height":900},False),("mobile",{"width":390,"height":844},True)):
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); r=pg.goto(u,wait_until="domcontentloaded",timeout=30000); pg.wait_for_timeout(3500)
                # dismiss common overlays
                for sel in ["button:has-text('Got it')","button:has-text('Accept all')","button:has-text('OK')","button:has-text('Accept necessary only')","button:has-text('Allow all cookies')","[aria-label='Close']","button:has-text('Accept')"]:
                    try: pg.locator(sel).first.click(timeout=800)
                    except: pass
                pg.wait_for_timeout(800)
                pg.screenshot(path=f"{OUT}/{n}-{v}-{tag}.png", full_page=False)
                print(n,v,tag,r.status if r else None,repr(pg.title()[:50]),flush=True); ctx.close()
            except Exception as e: print(n,v,tag,"ERR",str(e)[:80],flush=True)
    b.close()
