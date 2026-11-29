import os, re, json, urllib.request, urllib.parse, sys
env = {}
for f in ["/home/robbe/blkout/platform/apps/comms-blkout/.env", "/home/robbe/blkout/platform/.env"]:
    try:
        for line in open(f):
            m = re.match(r'^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?', line)
            if m and m.group(1) not in env: env[m.group(1)] = m.group(2).strip()
    except FileNotFoundError: pass
tok = os.environ.get("META_PAGE_TOKEN") or env.get("IG_ACCESS_TOKEN") or env.get("META_PAGE_TOKEN")
uid = os.environ.get("IG_USER_ID") or env.get("IG_USER_ID")
if tok and not uid:  # a Page token can name its own Instagram business account
    try:
        uid = json.load(urllib.request.urlopen("https://graph.facebook.com/v21.0/me?" + urllib.parse.urlencode({"fields":"instagram_business_account","access_token":tok}), timeout=30)).get("instagram_business_account",{}).get("id")
    except Exception as e: print("could not look up IG id:", e)
print("token found:", bool(tok), "| ig user id found:", bool(uid))
if not (tok and uid): sys.exit("FAILED: missing credentials")
handles = ["bmm.london","bootyldn","wise_thoughts_arts","saffron.cherry","thetruth.ldn","blackqueersconnect","blackconnection50","kinfolknetwork","shd_sundayhappyday","tuffswagentertainment"]
for h in handles:
    fields = f"business_discovery.username({h}){{username,name,followers_count,media_count,media.limit(12){{timestamp,media_type,caption,permalink}}}}"
    url = f"https://graph.facebook.com/v21.0/{uid}?" + urllib.parse.urlencode({"fields": fields, "access_token": tok})
    try:
        d = json.load(urllib.request.urlopen(url, timeout=30))["business_discovery"]
        media = d.get("media", {}).get("data", [])
        recent = [m for m in media if m["timestamp"] >= "2026-11-01"]
        print(f"\n== @{h}: OK  followers={d.get('followers_count')} posts={d.get('media_count')} | {len(recent)} posts since 1 Nov")
        for m in recent[:8]:
            cap = (m.get("caption") or "").replace("\n"," ")[:150]
            print(f"   {m['timestamp'][:10]} {m['media_type']:<14} {cap}")
    except urllib.error.HTTPError as e:
        err = json.loads(e.read()).get("error", {})
        print(f"\n== @{h}: FAILED {err.get('code')} {err.get('message','')[:140]}")
