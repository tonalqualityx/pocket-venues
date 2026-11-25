"""Shoot the UI images embedded in public help/docs pages (signed-in and admin screens).
Run: /home/mike/Documents/Wright/.venv-qa/bin/python -I research/scripts/shoot-full-app.py [name-filter]
For each entry: open the page, find the embedded <img> whose src contains MATCH (nth hit),
take an element screenshot at desktop 1440x900 and mobile 390x844 (is_mobile, iPhone UA, 2x).
No accounts, no logins, no forms."""
import sys
from playwright.sync_api import sync_playwright
OUT="/home/mike/Documents/projects/pocket-venues/research/shots-full-app"
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36"
MUA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mobile/15E148 Safari/604.1"
MUA="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"
CAL="https://cal.com/help/"; MI="https://docs.mightynetworks.com/"; GH="https://docs.github.com/en/"; GHO="https://ghost.org/faq/managing-your-team/"
HC="https://support.hipcamp.com/hc/en-us/articles/"
# (file stem, page url, src substring, nth)
T=[
 ("calcom-home-dashboard",CAL+"quick-start/home-cal-agent","images/home/home.png",0),
 ("calcom-bookings-requests",CAL+"bookings/manage-a-booking","bookings/manage/bookings-list.png",0),
 ("calcom-bookings-bulk-actions",CAL+"bookings/bulk-actions","bulk-actions-bar.png",0),
 ("calcom-profile-settings",CAL+"my-account/profile-settings","images/account/profile.png",0),
 ("calcom-onboarding-details",CAL+"quick-start/complete-onboarding","onboarding/add-your-details.png",0),
 ("calcom-onboarding-plan",CAL+"quick-start/complete-onboarding","onboarding/select-plan.png",0),
 ("calcom-notification-preferences",CAL+"bookings/notification-preferences","bookings/notification-preferences.png",0),
 ("calcom-availability-weekly-hours",CAL+"availabilities/set-up-your-availability","availability/weekly-hours.png",0),
 ("calcom-availability-date-override",CAL+"availabilities/set-up-your-availability","availability/date-override.png",0),
 ("calcom-bookings-filter",CAL+"bookings/past-bookings-filtering","created-at-filter.png",0),
 ("calcom-admin-team-settings",CAL+"teams/team-settings","teams/team-settings.png",0),
 ("calcom-admin-invite-member",CAL+"teams/invite-team-members","teams/invite-member.png",0),
 ("mighty-admin-invite-requests",MI+"for-hosts/payments-and-access/how-do-i-manage-sent-invites-and-requests-to-join","Screenshot-2026-07-14-at-3.00.51-PM",0),
 ("mighty-admin-settings",MI+"for-hosts/admin-and-moderation/how-do-i-manage-my-admin-settings","Screenshot2026-02-12at3.44.32PM",0),
 ("mighty-admin-privacy-access",MI+"for-hosts/setting-up-your-network/how-do-i-set-the-privacy-settings-for-my-network","Screenshot2025-12-19at10.53.45AM",0),
 ("mighty-admin-members-list",MI+"for-hosts/admin-and-moderation/how-do-i-view-and-manage-my-members","Screenshot2026-02-17at7.37.39AM",0),
 ("mighty-search-results",MI+"for-hosts/admin-and-moderation/how-do-i-use-the-search-function-in-my-mighty-network","Screenshot-2026-06-03-at-2.10.57-PM",0),
 ("mighty-calendar-month",MI+"for-hosts/events-and-livestream/is-there-a-calendar-view-for-events","is-there-a-calendar-view-for-events/",0),
 ("mighty-calendar-list",MI+"for-hosts/events-and-livestream/is-there-a-calendar-view-for-events","is-there-a-calendar-view-for-events/",1),
 ("mighty-personal-settings",MI+"for-members/account-and-purchases/how-do-i-manage-my-personal-settings","Screenshot-2026-05-20-at-9.55.57-AM",0),
 ("ghost-profile-edit",GHO,"staff-users-upload-change-staff-user",0),
 ("ghost-admin-change-role",GHO,"staff-users-change-role",0),
 ("ghost-notifications-staff",GHO,"settings-staff-notifications",0),
 ("github-inbox-notifications",GH+"account-and-profile/managing-subscriptions-and-notifications-on-github/viewing-and-triaging-notifications/managing-notifications-from-your-inbox","custom-filter-example",0),
 ("github-profile-edit",GH+"account-and-profile/setting-up-and-managing-your-github-profile/customizing-your-profile/personalizing-your-profile","edit-profile-photo",0),
 ("github-search-filter-bar",GH+"issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests","issues-search-bar",0),
 ("github-search-filter-dropdown",GH+"issues/tracking-your-work-with-issues/using-issues/filtering-and-searching-issues-and-pull-requests","issues-filter-dropdown",0),
 ("hipcamp-availability-block-days",HC+"360039020711-How-do-I-block-and-unblock-days-on-the-Calendar","29833757938836",0),
 ("hipcamp-availability-block-months",HC+"360038624232-How-do-I-block-off-months-at-a-time-in-my-calendar-Desktop","29833718677908",0),
 ("hipcamp-availability-mobile-calendar",HC+"360039020711-How-do-I-block-and-unblock-days-on-the-Calendar","29833757945492",0),
 ("mighty-onboarding-signup-b",MI+"for-members/explore-mighty/how-do-i-join-a-mighty-network","how-do-i-join-a-mighty-network/",2),
 ("mighty-onboarding-signup-c",MI+"for-members/explore-mighty/how-do-i-join-a-mighty-network","how-do-i-join-a-mighty-network/",3),
 ("mastodon-inbox-conversations","https://docs.joinmastodon.org/user/network/","assets/dm-column.png",0),
 ("mastodon-notifications","https://docs.joinmastodon.org/user/network/","assets/notifications.png",0),
 ("mastodon-search-filters","https://docs.joinmastodon.org/user/network/","assets/search.png",0),
 ("mastodon-search-results","https://docs.joinmastodon.org/user/network/","assets/search-accounts.png",0),
 ("mastodon-profile-card","https://docs.joinmastodon.org/user/profile/","assets/profile-card.png",0),
 ("mastodon-moderation-report","https://docs.joinmastodon.org/user/moderating/","assets/report-modal.png",0),
 ("calendly-availability-default-schedule","https://calendly.com/blog/getting-started-availability","Defaultschedule.png",0),
 ("wordpress-admin-general-settings","https://wordpress.org/documentation/article/settings-general-screen/","general-settings.jpg",0),
 ("wordpress-admin-discussion-settings","https://wordpress.org/documentation/article/settings-discussion-screen/","settings-discussion-screenshot",0),
 ("wordpress-dashboard-home","https://wordpress.org/documentation/article/administration-screens/","administrations_screen_4.9.4_with_note.jpg",0),
 ("wordpress-profile-edit","https://wordpress.org/documentation/article/users-your-profile-screen/","2018/10/profile.png",0),
 ("wordpress-admin-add-user","https://wordpress.org/documentation/article/users-add-new-screen/","add-user.png",0),
]
flt=sys.argv[1:] 
with sync_playwright() as p:
    b=p.chromium.launch()
    for stem,url,key,nth in T:
        if flt and not any(f in stem for f in flt): continue
        for tag,vp,mob,dsf in (("desktop",{"width":1440,"height":900},False,2),("mobile",{"width":390,"height":844},True,2)):
            try:
                ctx=b.new_context(viewport=vp,is_mobile=mob,has_touch=mob,device_scale_factor=dsf,user_agent=MUA if mob else UA)
                pg=ctx.new_page(); r=pg.goto(url,wait_until="domcontentloaded",timeout=30000); pg.wait_for_timeout(2500)
                for y in range(0,20000,1000):
                    pg.evaluate(f"window.scrollTo(0,{y})"); pg.wait_for_timeout(120)
                pg.add_style_tag(content='*{scroll-behavior:auto!important}'); pg.evaluate("k=>document.querySelectorAll('*').forEach(e=>{const p=getComputedStyle(e).position; if((p==='fixed'||p==='sticky')&&!e.querySelector('img[src*=\\''+k+'\\']'))e.style.visibility='hidden'})",key)
                loc=pg.locator(f"img[src*='{key}'], img[srcset*='{key}']").nth(nth)
                loc.scroll_into_view_if_needed(timeout=8000); pg.wait_for_timeout(1200)
                loc.screenshot(path=f"{OUT}/{stem}-{tag}.png",timeout=15000)
                print(stem,tag,r.status,flush=True); ctx.close()
            except Exception as e: print(stem,tag,"ERR",str(e)[:90],flush=True)
    b.close()
