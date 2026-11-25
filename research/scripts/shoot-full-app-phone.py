"""Round 2: native phone-layout screens, shot reproducibly.
Run: /home/mike/Documents/Wright/.venv-qa/bin/python -I research/scripts/shoot-full-app-phone.py [name-filter]
Three sources, none needing an account, login or form submit:
  APPS  - App Store screenshot-gallery images (public mzstatic CDN URLs of each app's listing). One image = one phone
          screen. Element screenshot of the image, once in a 390 mobile context and once in a 1440 desktop context
          (so the -desktop file is the same image rendered on a desktop viewport).
  WP    - WordPress Playground (playground.wordpress.net), an open-source in-browser WordPress sandbox with a throwaway
          admin that needs no signup. Real wp-admin responsive layout at 390 (mobile) and the same page at 1440 (desktop).
  PAGES - public responsive signup pages rendered at 390 / 1440 (viewport shot only; nothing is typed or submitted).
"""
import sys
from playwright.sync_api import sync_playwright
OUT="/home/mike/Documents/projects/pocket-venues/research/shots-full-app"
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
MUA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
VPS=(("desktop",{"width":1440,"height":900},False,1),("mobile",{"width":390,"height":844},True,2))
APPS=[
 ("airbnb-app-availability-host-calendar","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/7a/aa/72/7aaa7257-4275-e790-1367-fd471475158b/6_APP_IPHONE_67_6.jpg/600x1300bb.jpg"),
 ("bandsintown-app-notifications-alerts","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/2b/3c/38/2b3c38c2-dcf7-ddd4-fd3c-efa06d2feca6/e846d675-b909-4487-a42d-494b05dc9db4_06_Save.png/600x1300bb.jpg"),
 ("bandsintown-app-onboarding-follow-artists","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/4d/d9/88/4dd98826-cc44-4804-cc21-8b08575781c8/af52769e-9a90-45f9-9689-e1720d4c49f6_04_Following.png/600x1300bb.jpg"),
 ("bandsintown-app-onboarding-sync-music","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/b6/ca/a3/b6caa3db-ef14-960e-de34-1fa4dba36073/d5e779c8-2cb3-4d0b-98e1-663b99641ea4_05_Sync.png/600x1300bb.jpg"),
 ("calcom-app-availability-schedules","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/8e/39/eb/8e39eb77-7891-fbf3-9f1d-26d21b2b96eb/Group_3.png/600x1300bb.jpg"),
 ("calcom-app-inbox-bookings-list","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/22/0f/27/220f2767-a091-3b1a-bf1c-cbe27a146228/Group_2.png/600x1300bb.jpg"),
 ("calendly-app-dashboard-today","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/f9/a5/11/f9a5118e-5c5c-b11c-6de6-4531d7ea6efb/1.png/600x1300bb.jpg"),
 ("circle-app-inbox-notifications","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/be/bd/8b/bebd8bf6-d6ca-2925-f230-d8cdedb2b95b/7.jpg/600x1300bb.jpg"),
 ("etsy-app-search-orders-filter","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/c7/74/ae/c774ae5f-69db-0325-6342-49388e6fceca/47d6a355-1d61-4d76-8658-222863ba14a0_2023_Q2_ESA_1242x2208_iPhone_5.5_EN_3.jpg/600x1300bb.jpg"),
 ("eventbrite-app-dashboard-sales","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/d5/5b/b8/d55bb840-a4a1-b658-5c38-b845500ce26e/Eventbrite-AppStore-01.jpg/600x1300bb.jpg"),
 ("github-app-dashboard-home","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/89/7f/b9/897fb905-77c5-838d-e684-e5c155cf6191/iPhone_17_Pro_Max-0-Home.png/600x1300bb.jpg"),
 ("github-app-inbox","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/5d/6d/bf/5d6dbf80-c92a-da4f-68f1-cc38d333226c/iPhone_17_Pro_Max-1-Inbox.png/600x1300bb.jpg"),
 ("google-app-availability-calendar","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/3f/f7/8c/3ff78cf3-b3d7-d0ed-e3bc-12879b7714a0/APP_IPHONE_65-0.png/600x1300bb.jpg"),
 ("hipcamp-app-availability-calendar","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/7e/39/dd/7e39ddc7-da4b-6b33-125b-742f39104a2d/02-US-6-9-INCH-APP-STORE.png/600x1300bb.jpg"),
 ("hipcamp-app-profile-view","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/50/e8/ab/50e8abb7-3ada-b3fd-e74a-40db3916d09a/10-US-6-9-INCH-APP-STORE.png/600x1300bb.jpg"),
 ("hipcamp-app-search-filters","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/4e/4b/4a/4e4b4a37-97bb-346d-522b-18e4689eb080/06-US-6-9-INCH-APP-STORE.png/600x1300bb.jpg"),
 ("hipcamp-app-search-map-filters","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/77/73/ed/7773ed73-c742-0dda-d0ea-2f78bec18371/01b-ASA-COMP-6-9-INCH-APP-STORE-PDP.png/600x1300bb.jpg"),
 ("mastodon-app-profile-view","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource112/v4/3c/a2/eb/3ca2eb35-0b4a-7cbf-110a-46f5eb947f26/60302dfd-4af3-481b-9912-48f7fe4b6d20_5.5_inch_iPhone_Slice_3.png/600x1300bb.jpg"),
 ("meetup-app-inbox-messages","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/9e/f9/4a/9ef94aa2-c7d1-3360-66cf-01014119e162/EN_Meetup_1242x2688_iPhone65_05.png/600x1300bb.jpg"),
 ("meetup-app-onboarding-welcome","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/8b/af/14/8baf1476-cbec-bf09-e017-bb429eef7c53/EN_Meetup_1242x2688_iPhone65_03.png/600x1300bb.jpg"),
 ("meetup-app-profile-view","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/ed/fe/8f/edfe8f1e-a95d-cb74-af26-382b7b194c82/EN_Meetup_1242x2688_iPhone65_06.png/600x1300bb.jpg"),
 ("meetup-app-search-events","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource221/v4/a6/a2/70/a6a270d9-db85-e081-a4f7-0b4ad1f354bb/EN_Meetup_1242x2688_iPhone65_02.png/600x1300bb.jpg"),
 ("peerspace-app-inbox-requests","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/82/58/e9/8258e9c6-a514-0eed-1941-0cff5f6c9369/c7be5471-04d7-49be-be43-3869349ff8e4_4.jpg/600x1300bb.jpg"),
 ("shopify-app-admin-orders","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/0b/9c/2b/0b9c2b30-5eb8-8836-f076-ddf5215dd96e/07-order-fulfillment.png/600x1300bb.jpg"),
 ("shopify-app-dashboard-home","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/69/6c/c3/696cc377-99a4-f29b-245a-9eb15c58f015/09-pulse.png/600x1300bb.jpg"),
 ("songkick-app-notifications-alert","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/d7/96/50/d79650f0-8d19-010b-3d3b-df78c46f1cd9/875c9f7d-75f8-4fc3-8b42-59252991dc17_3_-_screenshot.jpg/600x1300bb.jpg"),
 ("songkick-app-search-filters","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/80/76/0b/80760b11-b95d-68de-cc7b-c9a87b8e74fa/3c923284-8d22-40eb-b565-320621683642_6_-_screenshot.jpg/600x1300bb.jpg"),
 ("squarespace-app-admin-alerts","https://is1-ssl.mzstatic.com/image/thumb/PurpleSource211/v4/1d/2a/52/1d2a5274-8be0-7072-edde-f962b772d2ab/7_APP_IPHONE_67_7.png/600x1300bb.jpg"),
 ("wordpress-app-dashboard-my-site","https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/6d/bb/10/6dbb10db-ce3f-037a-7bd9-20b2b3b10b52/f664bcd7-5b64-4686-8819-48bdb0e1eec6_iPhone_8_Plus-4-MySite.png/600x1300bb.jpg"),
 ("wordpress-app-inbox-notifications","https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b3/c7/b1/b3c7b17d-82a3-7aff-5833-f8fd0e94bf38/e5055b89-be21-4c4a-b3d9-d5e7a3818146_iPhone_8_Plus-5-Notifications.png/600x1300bb.jpg"),
]
# (stem, wp-admin path, selector to scroll to, or "")
WP=[
 ("wordpress-playground-dashboard","/wp-admin/index.php",""),
 ("wordpress-playground-inbox-comments-queue","/wp-admin/edit-comments.php",""),
 ("wordpress-playground-profile-edit","/wp-admin/profile.php","#first_name"),
 ("wordpress-playground-notification-settings","/wp-admin/options-discussion.php","#comments_notify"),
 ("wordpress-playground-admin-membership","/wp-admin/options-general.php","#users_can_register"),
 ("wordpress-playground-admin-users-search-filter","/wp-admin/users.php",""),
 ("wordpress-playground-admin-add-user","/wp-admin/user-new.php",""),
]
PAGES=[
 ("calcom-signup-page","https://cal.com/signup"),
]
flt=sys.argv[1:]
def want(s): return not flt or any(f in s for f in flt)
with sync_playwright() as p:
    b=p.chromium.launch()
    for stem,url in APPS:
        if not want(stem): continue
        for tag,vp,mob,dsf in VPS:
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,device_scale_factor=dsf,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); r=pg.goto(url,wait_until="load",timeout=30000)
                pg.locator("img").first.screenshot(path=f"{OUT}/{stem}-{tag}.png"); print(stem,tag,r.status,flush=True); ctx.close()
            except Exception as e: print(stem,tag,"ERR",str(e)[:90],flush=True)
    for stem,path,sel in WP:
        if not want(stem): continue
        for tag,vp,mob,dsf in VPS:
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,device_scale_factor=dsf,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); pg.goto("https://playground.wordpress.net/?url="+path,wait_until="domcontentloaded",timeout=60000); pg.wait_for_timeout(22000)
                fr=[f for f in pg.frames if "wpsandbox" in f.url and "wp-admin" in f.url]
                if sel and fr: fr[0].evaluate("s=>{const e=document.querySelector(s); if(e){e.scrollIntoView({block:'center'})}}",sel); pg.wait_for_timeout(800)
                pg.locator("iframe.playground-viewport").screenshot(path=f"{OUT}/{stem}-{tag}.png"); print(stem,tag,"ok",flush=True); ctx.close()
            except Exception as e: print(stem,tag,"ERR",str(e)[:90],flush=True)
    for stem,url in PAGES:
        if not want(stem): continue
        for tag,vp,mob,dsf in VPS:
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,device_scale_factor=dsf,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); r=pg.goto(url,wait_until="domcontentloaded",timeout=30000); pg.wait_for_timeout(3500)
                for sel in ["button:has-text('Accept all')","button:has-text('Reject all')","button:has-text('Accept')"]:
                    try: pg.locator(sel).first.click(timeout=1200); break
                    except: pass
                pg.wait_for_timeout(800); pg.screenshot(path=f"{OUT}/{stem}-{tag}.png"); print(stem,tag,r.status,flush=True); ctx.close()
            except Exception as e: print(stem,tag,"ERR",str(e)[:90],flush=True)
    b.close()
