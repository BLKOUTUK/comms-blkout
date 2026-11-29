# Read-only check (29 Nov 2026): which candidate handles can Business Discovery read,
# and do image URLs come back for IMAGE and CAROUSEL posts (the flyer reader needs them)?
import os, json, urllib.request, urllib.parse
tok, uid = os.environ["META_PAGE_TOKEN"], os.environ["IG_USER_ID"]
handles = [h.strip() for h in open(os.path.join(os.path.dirname(__file__), "ig-watchlist-candidates.txt")) if h.strip()]
ok = fail = 0; img_ok = img_missing = 0
for h in handles:
    fields = f"business_discovery.username({h}){{username,followers_count,media.limit(6){{timestamp,media_type,media_url,permalink,children{{media_type,media_url}}}}}}"
    url = f"https://graph.facebook.com/v21.0/{uid}?" + urllib.parse.urlencode({"fields": fields, "access_token": tok})
    try:
        d = json.load(urllib.request.urlopen(url, timeout=30))["business_discovery"]
        media = d.get("media", {}).get("data", [])
        for m in media:
            if m["media_type"] in ("IMAGE", "CAROUSEL_ALBUM"):
                urls = [m.get("media_url")] + [c.get("media_url") for c in m.get("children", {}).get("data", [])]
                if any(urls): img_ok += 1
                else: img_missing += 1
        last = media[0]["timestamp"][:10] if media else "-"
        print(f"OK     @{h:<28} followers={d.get('followers_count')} last_post={last}"); ok += 1
    except urllib.error.HTTPError as e:
        err = json.loads(e.read()).get("error", {})
        print(f"FAILED @{h:<28} {err.get('code')} {err.get('message','')[:90]}"); fail += 1
print(f"\nreadable {ok} / {len(handles)}, unreadable {fail}; image posts with a media_url {img_ok}, without {img_missing}")
