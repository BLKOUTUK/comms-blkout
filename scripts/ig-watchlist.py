# Weekly Instagram organiser watchlist (29 Nov 2026).
# Reads recent posts of every active instagram row in public.event_watchlist through Meta
# Business Discovery (free, official, read-only), has a vision model read caption + flyer,
# drops past/duplicate events, and inserts the rest into public.events as status 'pending'
# for moderation. Every post read is recorded in event_watchlist_seen so nothing is read twice.
#
#   python3 -I scripts/ig-watchlist.py            live run
#   python3 -I scripts/ig-watchlist.py --dry-run  read + extract + dedupe, write nothing
#
# Env: META_PAGE_TOKEN, IG_USER_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENROUTER_API_KEY,
#      optional TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID, LOOKBACK_DAYS (default 8), IG_MODEL.
import base64, datetime as dt, time, json, os, re, sys, urllib.error, urllib.parse, urllib.request

DRY = "--dry-run" in sys.argv
E = os.environ
GRAPH = "https://graph.facebook.com/v21.0"
MODEL = E.get("IG_MODEL") or "anthropic/claude-haiku-5.5"
LOOKBACK = int(E.get("LOOKBACK_DAYS") or 8)
TODAY = dt.date.today()
NOW = dt.datetime.now(dt.timezone.utc)
SB = E["SUPABASE_URL"].rstrip("/") + "/rest/v1"
SBH = {"apikey": E["SUPABASE_SERVICE_ROLE_KEY"], "Authorization": "Bearer " + E["SUPABASE_SERVICE_ROLE_KEY"],
       "Content-Type": "application/json"}


def http(url, data=None, headers=None, method=None, timeout=60):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers=headers or {}, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


def sb_get(path):
    return http(f"{SB}/{path}", headers=SBH)


def sb_write(path, rows, method="POST", prefer="return=representation"):
    if DRY:
        return [{"id": "dry-run"}]
    return http(f"{SB}/{path}", rows, {**SBH, "Prefer": prefer}, method)


def norm(s):
    return re.sub(r"[^a-z0-9 ]", " ", (s or "").lower())


def words(s):
    stop = {"the", "a", "an", "and", "of", "at", "in", "on", "for", "with", "x", "presents", "london", "uk"}
    return {w for w in norm(s).split() if len(w) > 2 and w not in stop}


def image_parts(post):
    urls = [post.get("media_url")] if post["media_type"] == "IMAGE" else []
    urls += [c.get("media_url") for c in post.get("children", {}).get("data", []) if c.get("media_type") == "IMAGE"]
    parts = []
    for u in [u for u in urls if u][:3]:  # links expire: download now, send inline
        try:
            with urllib.request.urlopen(u, timeout=30) as r:
                b = r.read()
            if len(b) < 4_500_000:
                parts.append({"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(b).decode()}})
        except Exception:
            pass
    return parts


PROMPT = """You read Instagram posts from UK organisers of Black queer events and pull out any events they announce.
Today is {today}. The post was published {posted} by {name} (@{handle}).
Caption:
<<<
{caption}
>>>
The flyer image(s), if any, are attached; dates and venues are often only on the flyer.

Reply with JSON only, no prose:
{{"events": [{{"title": "...", "date": "YYYY-MM-DD", "weekday_stated": "Saturday or null if the post names no weekday",
  "start_time": "HH:MM or null", "end_time": "HH:MM or null", "venue": "venue name and address/area, or 'Online', or null",
  "city": "...", "price": "e.g. Free, £10, or null", "ticket_url": "full URL if given, else null",
  "summary": "one or two plain sentences on what the event is, from the post only"}}]}}
Rules: only events with a specific date that the post announces or sells tickets for. A recap of a past event,
a sold-out thank-you, a quote card, a podcast episode or a general announcement is NOT an event: return {{"events": []}}.
If the date has no year, choose the next occurrence on or after the post date. Never invent details the post does not give."""


def extract(post, w):
    content = [{"type": "text", "text": PROMPT.format(today=TODAY.isoformat(), posted=post["timestamp"][:10], name=w["name"],
                                                      handle=w["handle"], caption=(post.get("caption") or "(no caption)")[:3000])}]
    content += image_parts(post)
    last = None
    for _ in range(2):  # one retry on a malformed reply
        r = http("https://openrouter.ai/api/v1/chat/completions",
                 {"model": MODEL, "messages": [{"role": "user", "content": content}], "temperature": 0, "max_tokens": 2000,
                  "response_format": {"type": "json_object"}},
                 {"Authorization": "Bearer " + E["OPENROUTER_API_KEY"], "Content-Type": "application/json"}, timeout=120)
        txt = (r.get("choices") or [{}])[0].get("message", {}).get("content") or ""
        m = re.search(r"\{.*\}", txt, re.S)
        try:
            return json.loads(m.group(0)).get("events", []) if m else []
        except json.JSONDecodeError as e:
            last = e
    raise last


DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def gate(ev):
    """Return (date, reason). reason None = keep."""
    try:
        d = dt.date.fromisoformat(ev["date"])
    except Exception:
        return None, "no_date"
    wd = (ev.get("weekday_stated") or "").strip().lower()
    if wd in DAYS and DAYS[d.weekday()] != wd:
        alt = d.replace(year=d.year + 1)  # "Saturday 2nd January" picked in the wrong year
        if DAYS[alt.weekday()] == wd and alt <= TODAY + dt.timedelta(days=240):
            d = alt
        else:
            return d, "weekday_mismatch"
    if d < TODAY:
        return d, "past"
    if d > TODAY + dt.timedelta(days=240):
        return d, "too_far"
    return d, None


def is_duplicate(ev, d, w, permalink):
    rows = sb_get(f"events?select=id,title,organizer,url,status&date=eq.{d.isoformat()}")
    org_keys = {norm(w["name"]).strip(), norm(w["handle"].replace(".", " ").replace("_", " ")).strip()}
    tw = words(ev.get("title"))
    for r in rows:
        if r.get("url") and r["url"] in (permalink, ev.get("ticket_url")):
            return r
        rw = words(r.get("title"))
        overlap = len(tw & rw) / len(tw | rw) if tw and rw else 0
        if overlap >= 0.4:
            return r
        o = norm(r.get("organizer")).strip()  # same organiser, same day: only a duplicate if the titles share a word
        if o and overlap > 0 and any(k and (k in o or o in k) for k in org_keys):
            return r
    return None


def telegram(text):
    if DRY or not E.get("TELEGRAM_BOT_TOKEN"):
        print("\n[telegram]\n" + text)
        return
    try:
        http(f"https://api.telegram.org/bot{E['TELEGRAM_BOT_TOKEN']}/sendMessage",
             {"chat_id": E["TELEGRAM_CHAT_ID"], "text": text, "disable_web_page_preview": True},
             {"Content-Type": "application/json"})
    except Exception as e:
        print("telegram failed:", e)


def health(found, error):
    if DRY:
        return
    prev = (sb_get("scraper_source_health?select=consecutive_failures&source_id=eq.instagram_watchlist") or [{}])
    fails = 0 if not error else (prev[0].get("consecutive_failures") or 0) + 1 if prev else 1
    row = {"source_id": "instagram_watchlist", "source_name": "Instagram organiser watchlist", "last_run_at": NOW.isoformat(),
           "last_found": found, "last_error": error, "consecutive_failures": fails}
    if not error:
        row["last_ok_at"] = NOW.isoformat()
    sb_write("scraper_source_health?on_conflict=source_id", [row], prefer="resolution=merge-duplicates,return=minimal")


def main():
    if not E.get("OPENROUTER_API_KEY"):
        print("FAILED: OPENROUTER_API_KEY not set; no posts read")
        health(0, "OPENROUTER_API_KEY not set")
        telegram("Instagram watchlist FAILED: no OpenRouter key on GitHub, so nothing was read this week.")
        sys.exit(1)
    watch = sb_get("event_watchlist?select=id,handle,name&platform=eq.instagram&active=eq.true&order=last_checked_at.asc.nullsfirst,handle")
    if E.get("HANDLES"):  # testing: limit to named accounts
        watch = [w for w in watch if w["handle"] in E["HANDLES"].split(",")]
    since = NOW - dt.timedelta(days=LOOKBACK)
    stats = {"accounts": len(watch), "read": 0, "posted": 0, "posts": 0, "unreadable": [], "inserted": [], "dupes": 0, "llm_fail": 0}
    pending = {}  # (handle, date) -> event, collapses repeat posts about the same night
    for w in watch:
        fields = (f"business_discovery.username({w['handle']}){{media.limit(10){{timestamp,media_type,caption,media_url,"
                  f"permalink,children{{media_type,media_url}}}}}}")
        media, err = [], None
        for attempt in range(4):
            try:
                d = http(f"{GRAPH}/{E['IG_USER_ID']}?" + urllib.parse.urlencode({"fields": fields, "access_token": E["META_PAGE_TOKEN"]}))
                media, err = d["business_discovery"].get("media", {}).get("data", []), None
                break
            except urllib.error.HTTPError as e:
                info = json.loads(e.read() or b"{}").get("error", {})
                err = (info.get("message") or f"HTTP {e.code}")[:200]
                if info.get("code") in (4, 17, 32, 613) and attempt < 3:  # Meta rate limits: wait, then retry
                    print(f"  rate limited on @{w['handle']}, waiting 5 min")
                    time.sleep(300)
                    continue
                break
            except Exception as e:
                err = str(e)[:200]
                break
        recent = [m for m in media if dt.datetime.fromisoformat(m["timestamp"].replace("+0000", "+00:00")) >= since]
        if err:
            stats["unreadable"].append(w["handle"])
        else:
            stats["read"] += 1
        if recent:
            stats["posted"] += 1
        links = ",".join(json.dumps(m["permalink"]) for m in recent)
        seen = {r["permalink"] for r in sb_get(f"event_watchlist_seen?select=permalink&permalink=in.({urllib.parse.quote(links)})")} if recent else set()
        found = 0
        ledger = []
        for m in recent:
            if m["permalink"] in seen:
                continue
            stats["posts"] += 1
            try:
                evs = extract(m, w)
            except Exception as e:
                stats["llm_fail"] += 1
                print(f"  extract FAILED @{w['handle']} {m['permalink']}: {e}")
                ledger.append({"permalink": m["permalink"], "handle": w["handle"], "posted_at": m["timestamp"], "result": "failed"})
                continue
            result = "not_event" if not evs else None
            for ev in evs:
                day, why = gate(ev)
                if why:
                    print(f"  skip ({why}) @{w['handle']} {day} {ev.get('title')}")
                    result = result or why
                    continue
                dup = is_duplicate(ev, day, w, m["permalink"])
                if dup:
                    stats["dupes"] += 1
                    print(f"  duplicate @{w['handle']} {day} {ev.get('title')!r} ~ {dup['title']!r} ({dup['status']})")
                    result = result or "duplicate"
                    continue
                key = (w["handle"], day)
                if key in pending:
                    result = result or "duplicate"
                    continue
                pending[key] = (ev, day, w, m)
                found += 1
                result = "queued"
            ledger.append({"permalink": m["permalink"], "handle": w["handle"], "posted_at": m["timestamp"], "result": result or "not_event"})
        if not DRY:
            sb_write(f"event_watchlist?id=eq.{w['id']}", {"last_checked_at": NOW.isoformat(), "last_found": found, "last_error": err},
                     method="PATCH", prefer="return=minimal")
        if ledger:
            # failed extractions are not recorded, so next week's run retries them
            keep = [l for l in ledger if l["result"] != "failed"]
            if keep:
                sb_write("event_watchlist_seen?on_conflict=permalink", keep, prefer="resolution=merge-duplicates,return=minimal")
        print(f"{'ERR' if err else 'ok '} @{w['handle']:<26} recent={len(recent)} new={found}" + (f" ({err})" if err else ""))

    for (handle, day), (ev, day, w, m) in sorted(pending.items(), key=lambda kv: kv[0][1]):
        venue, city = ev.get("venue") or "", ev.get("city") or ""
        loc = (venue + (", " + city if city and city.lower() not in venue.lower() else "")).strip(", ") or None
        row = {"title": ev["title"][:200], "date": day.isoformat(), "start_time": ev.get("start_time"), "end_time": ev.get("end_time"),
               "location": loc, "organizer": w["name"], "cost": ev.get("price") or None,
               "description": f"{ev.get('summary') or ''}\n\nFrom @{handle} on Instagram: {m['permalink']}".strip(),
               "url": ev.get("ticket_url") or m["permalink"], "status": "pending", "source": "Instagram",
               "source_platform": "instagram", "discovery_method": "instagram-watchlist"}
        row = {k: v for k, v in row.items() if v is not None}
        res = sb_write("events", [row])
        stats["inserted"].append(f"{day:%a %d %b} · {row['title']} · @{handle}")
        print(f"{'WOULD INSERT' if DRY else 'inserted'} {day} {row['title']!r} @{handle} -> {res[0].get('id')}")

    error = None
    if stats["read"] < max(1, stats["accounts"] // 2):
        error = f"only {stats['read']} of {stats['accounts']} accounts readable"
    elif stats["posts"] and stats["llm_fail"] > stats["posts"] // 2:
        error = f"flyer reader failed on {stats['llm_fail']} of {stats['posts']} posts"
    health(len(stats["inserted"]), error)
    lines = [f"{'FAILED: ' + error + chr(10) if error else ''}Instagram watchlist ({'DRY RUN, ' if DRY else ''}last {LOOKBACK} days): "
             f"checked {stats['read']} of {stats['accounts']} organisers, {stats['posted']} posted, {stats['posts']} new posts read.",
             f"{len(stats['inserted'])} new event(s) {'would go' if DRY else 'sent'} to moderation; {stats['dupes']} already listed."]
    lines += ["• " + s for s in stats["inserted"]]
    if stats["unreadable"]:
        lines.append("Couldn't read: " + ", ".join("@" + h for h in stats["unreadable"]))
    if stats["inserted"] and not DRY:
        lines.append("Review: https://comms.blkoutuk.com/admin/events")
    telegram("\n".join(lines))
    if error:
        sys.exit(1)


main()
