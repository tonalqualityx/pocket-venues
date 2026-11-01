import sys
from playwright.sync_api import sync_playwright
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
with sync_playwright() as p:
    b=p.chromium.launch()
    for url in sys.argv[1:]:
        ctx=b.new_context(viewport={"width":1440,"height":900},user_agent=UA)
        pg=ctx.new_page()
        try:
            pg.goto(url,wait_until="domcontentloaded",timeout=30000); pg.wait_for_timeout(3000)
            hs=pg.eval_on_selector_all("a[href]","els=>[...new Set(els.map(e=>e.href))]")
            print("##",url,len(hs))
            for h in hs[:70]: print(h)
        except Exception as e: print("ERR",url,e)
        ctx.close()
    b.close()
