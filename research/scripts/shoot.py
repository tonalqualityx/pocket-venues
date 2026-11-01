import sys, os
from playwright.sync_api import sync_playwright
OUT="/home/mike/Documents/projects/pocket-venues/research/shots"
SITES={
 "airbnb":["https://www.airbnb.com/","https://www.airbnb.com/s/Burlington--VT/homes"],
 "hipcamp":["https://www.hipcamp.com/","https://www.hipcamp.com/en-US/d/united-states/vermont/camping"],
 "peerspace":["https://www.peerspace.com/","https://www.peerspace.com/s/boston--ma/music-venue"],
 "sofar":["https://www.sofarsounds.com/",None],
 "groupmuse":["https://www.groupmuse.com/",None],
 "sidedoor":["https://www.sidedooraccess.com/",None],
 "bandcamp":["https://bandcamp.com/","https://daily.bandcamp.com/"],
 "bandsintown":["https://www.bandsintown.com/",None],
 "songkick":["https://www.songkick.com/",None],
 "ra":["https://ra.co/",None],
 "dice":["https://dice.fm/",None],
 "concertsinyourhome":["https://www.concertsinyourhome.com/",None],
 "houseconcerts":["https://www.houseconcerts.com/",None],
}
only=sys.argv[1:] 
with sync_playwright() as p:
    b=p.chromium.launch()
    for name,(home,second) in SITES.items():
        if only and name not in only: continue
        for view,url in (("home",home),("page2",second)):
            if not url: continue
            for tag,vp,mob in (("d",{"width":1440,"height":900},False),("m",{"width":390,"height":844},True)):
                try:
                    ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,device_scale_factor=1,
                        user_agent="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36" if not mob else "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1")
                    pg=ctx.new_page()
                    r=pg.goto(url,wait_until="domcontentloaded",timeout=30000)
                    pg.wait_for_timeout(4000)
                    title=pg.title()
                    f=f"{OUT}/{name}-{view}-{'desktop' if tag=='d' else 'mobile'}.png"
                    pg.screenshot(path=f,full_page=False)
                    print(name,view,tag,r.status if r else None,repr(title[:60]),flush=True)
                    ctx.close()
                except Exception as e:
                    print(name,view,tag,"ERR",str(e)[:100],flush=True)
    b.close()
