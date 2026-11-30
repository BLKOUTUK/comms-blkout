# Monthly thank-you to event organisers (Rob, 29-30 Nov 2026).
# On the 1st, takes every approved event dated in the previous month, groups them by organiser,
# splits first-timers (first ever event on the calendar fell that month) from returning organisers,
# finds Instagram handles (listing text, then the organiser watchlist), renders a 1080x1350 card,
# uploads it, and adds a DRAFT row to content_calendar for Instagram + Facebook. Nothing posts until
# Rob sets the row to Scheduled in Comms admin; the Post Register (post-register.yml) then posts it.
#
#   python3 -I scripts/monthly-thanks.py [--month 2026-11] [--dry-run]
#
# Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_BUCKET, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID,
#      CHROME (path to a headless Chrome; default google-chrome).
import argparse, datetime as dt, html, json, os, re, subprocess, sys, tempfile, urllib.error, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--month")
ap.add_argument("--dry-run", action="store_true")
ap.add_argument("--out", default="")
A = ap.parse_args()
E = os.environ
HERE = os.path.dirname(os.path.abspath(__file__))
SB = E["SUPABASE_URL"].rstrip("/")
H = {"apikey": E["SUPABASE_SERVICE_ROLE_KEY"], "Authorization": "Bearer " + E["SUPABASE_SERVICE_ROLE_KEY"]}

today = dt.date.today()
if A.month:
    start = dt.date.fromisoformat(A.month + "-01")
else:
    start = (today.replace(day=1) - dt.timedelta(days=1)).replace(day=1)
end = (start.replace(day=28) + dt.timedelta(days=4)).replace(day=1)  # first day of next month
MONTH = start.strftime("%B %Y")
MONTH_WORD = start.strftime("%B")
MAX_MENTIONS = 20  # Instagram ignores @mentions beyond 20 in one caption


def get(path):
    req = urllib.request.Request(f"{SB}/rest/v1/{path}", headers=H)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


# feeds, emails, placeholders, ticket platforms, ourselves
SKIP = re.compile(r"^(mailto:|website$|hand$|test$|unknown$|date$|tbc$|tba$|n/?a$|various$|organi[sz]er$)|feed$|\bblkout\b|outsavvy|eventbrite", re.I)
DOMAIN = re.compile(r"\.(com|org|net|lgbt|uk|co|io|london|events?)$", re.I)  # "consortium.lgbt" is a website, not a handle
squash = lambda s: re.sub(r"[^a-z0-9]", "", (s or "").lower())


def display(org):
    # "TRUTH (@thetruth.ldn)" -> "TRUTH"; "Writeidea Festival (London Borough of Tower Hamlets)" -> "Writeidea Festival"
    name = re.sub(r"\s*\([^)]*\)\s*$", "", org).strip() or org.strip()
    return re.sub(r"\s+/\s+", " & ", name)  # the slash is reserved for nothing; "Marie Loney / Glow" -> "Marie Loney & Glow"


def main():
    events = get(f"events?select=organizer,description,date&status=eq.approved&date=lt.{end.isoformat()}&organizer=not.is.null")
    watch = get("event_watchlist?select=handle,name&platform=eq.instagram")
    orgs, first_seen = {}, {}
    for e in events:
        org = (e["organizer"] or "").strip()
        if not org or SKIP.search(org):
            continue
        k = squash(display(org))
        first_seen[k] = min(first_seen.get(k, e["date"]), e["date"])
        if start.isoformat() <= e["date"] < end.isoformat():
            o = orgs.setdefault(k, {"name": display(org), "handle": None, "events": 0})
            o["events"] += 1
            m = re.search(r"(?:From @|\(@)([A-Za-z0-9_.]{2,30})", f"{org} {e.get('description') or ''}")
            if m and not o["handle"]:
                o["handle"] = m.group(1).rstrip(".")
    for k, o in orgs.items():
        if not o["handle"]:
            for w in watch:
                n = squash(w["name"])
                if n and (n == k or (len(n) >= 6 and n in k) or (len(k) >= 6 and k in n)):
                    o["handle"] = w["handle"]
                    break
        if not o["handle"] and re.fullmatch(r"[a-z0-9_]*[._][a-z0-9_.]+", o["name"]) and not DOMAIN.search(o["name"]):  # "dr.creatur3" is a handle
            o["handle"] = o["name"]
        o["new"] = first_seen[k] >= start.isoformat()
    alpha = lambda o: (o["handle"] or o["name"]).lower().lstrip("@")
    new = sorted([o for o in orgs.values() if o["new"]], key=alpha)
    back = sorted([o for o in orgs.values() if not o["new"]], key=alpha)
    if not orgs:
        print(f"FAILED: no approved organiser events found for {MONTH}")
        sys.exit(1)

    # ---- caption ----
    budget = [MAX_MENTIONS]

    def tag(o):
        if o["handle"] and budget[0] > 0:
            budget[0] -= 1
            return "@" + o["handle"]
        return o["name"]

    def join(names):
        return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]

    def line(group):
        tagged = [tag(o) for o in group]
        handles = [t for t in tagged if t.startswith("@")]
        names = [t for t in tagged if not t.startswith("@")]
        return " ".join(handles) + ((", plus " if handles else "") + join(names) if names else "")

    parts = [f"{MONTH_WORD} on the BLKOUT events calendar was made by these people.", ""]
    if new:
        parts += ["New to the list this month, welcome:", line(new), ""]
    if back:
        parts += ["Back again, thank you:", line(back), ""]
    parts += [
        "Every night out, book club, workshop and gathering we listed happened because someone booked the room, found the money and told people.",
        "",
        "We follow what you post and list what you're running at events.blkoutuk.com, free, so more of our people find you. "
        "If we've got something wrong, or you'd rather not be listed, message us.",
        "",
        "Running something for Black queer people? Put it on the list: https://events.blkoutuk.com/?utm_source=instagram&utm_medium=social&utm_campaign=monthly-thanks",
    ]
    caption = "\n".join(parts)
    if len(caption) > 2200:
        print(f"FAILED: caption {len(caption)}/2200 characters")
        sys.exit(1)

    # ---- cards: one name per line; a busy month becomes a carousel (max 10 slides) ----
    def li(o):
        return f'<li>@{html.escape(o["handle"])}</li>' if o["handle"] else f"<li>{html.escape(o['name'])}</li>"

    LABEL = {"new": ("New to the list", "welcome"), "back": ("Back again", "thank you")}
    template = open(os.path.join(HERE, "monthly-thanks-card.html")).read()
    chrome = E.get("CHROME") or "google-chrome"
    tmp = tempfile.mkdtemp()
    SIZE = 46 if len(new) + len(back) <= 8 else 42  # one size for every slide of the month

    def page(items, started, eyebrow, more, first=True):
        head = ('<h1>Made by these people<span class="stop">.</span></h1>'
                f'<div class="dek">Everyone who put on an event on our calendar in {MONTH_WORD}.</div>') if first else \
               '<h1 class="cont">Made by these people<span class="stop">.</span></h1>'
        body = ""
        for sec in ("new", "back"):
            group = [o for k, o in items if k == sec]
            if not group:
                continue
            first, tail = LABEL[sec]
            title = f'{first}{", continued" if sec in started else ""} <span class="dash">—</span> {tail}'
            body += f'<section><h2>{title}</h2><ul>{"".join(li(o) for o in group)}</ul></section>'
        return (template.replace("__EYEBROW__", eyebrow).replace("__HEAD__", head).replace("__SIZE__", str(SIZE)).replace("__BODY__", body)
                .replace("__MORE__", '<div class="more">More →</div>' if more else ""))

    def run_chrome(html_text, *args):
        f = os.path.join(tmp, "card.html")
        open(f, "w").write(html_text)
        return subprocess.run([chrome, "--headless=new", "--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=1",
                               "--window-size=1080,1350", "--virtual-time-budget=15000", *args, "file://" + f],
                              check=True, capture_output=True, text=True, timeout=120).stdout

    def fits(items, started, more=True):  # the last slide has no "More" line, so it holds a little more
        return 'data-fits="true"' in run_chrome(page(items, started, "<span>BLKOUT Events</span>", more, not started), "--dump-dom")

    queue = [("new", o) for o in new] + [("back", o) for o in back]
    slides, started = [], set()
    while queue:
        lo, hi = 1, len(queue)  # largest prefix that fits
        while lo < hi:
            mid = (lo + hi + 1) // 2
            lo, hi = (mid, hi) if fits(queue[:mid], started, mid < len(queue)) else (lo, mid - 1)
        slides.append((queue[:lo], set(started)))
        started |= {k for k, _ in queue[:lo]}
        queue = queue[lo:]
        if len(slides) == 10 and queue:
            print(f"FAILED: {len(queue)} organisers would not fit in a 10-card carousel")
            sys.exit(1)
    if len(slides) > 1:  # spread the names evenly rather than full cards and a sparse last one
        flat = [it for items, _ in slides for it in items]
        n, size = len(slides), -(-len(flat) // len(slides))
        even, seen = [], set()
        for j in range(n):
            chunk = flat[j * size:(j + 1) * size]
            even.append((chunk, set(seen)))
            seen |= {k for k, _ in chunk}
        # never end a slide on a section heading with a single name under it: carry that name forward
        chunks = [list(c) for c, _ in even]
        for j in range(len(chunks) - 1):
            c = chunks[j]
            if len(c) >= 2 and c[-1][0] != c[-2][0]:
                chunks[j + 1].insert(0, c.pop())
        even, seen = [], set()
        for chunk in chunks:
            even.append((chunk, set(seen)))
            seen |= {k for k, _ in chunk}
        if all(items for items, _ in even) and all(fits(items, st, j < len(even) - 1) for j, (items, st) in enumerate(even)):
            slides = even
    pngs = []
    for i, (items, st) in enumerate(slides, 1):
        eyebrow = f"<span>BLKOUT Events · {html.escape(MONTH)}</span>" + (f"<span>{i}/{len(slides)}</span>" if len(slides) > 1 else "")
        png = (A.out.replace(".png", f"-{i}.png") if A.out else os.path.join(tmp, f"monthly-thanks-{start:%Y-%m}-{i}.png"))
        run_chrome(page(items, st, eyebrow, i < len(slides), i == 1), f"--screenshot={png}")
        if not os.path.exists(png) or os.path.getsize(png) < 20_000:
            print("FAILED: card did not render")
            sys.exit(1)
        pngs.append(png)
    png = ", ".join(pngs)
    # names that look like taglines or raw input: shown to Rob to check before he schedules
    odd = [o["name"] for o in new + back if not o["handle"] and not re.search(r"[A-Z]", o["name"])]

    print(f"{MONTH}: {len(new)} new, {len(back)} returning organisers; card {png}\n--- caption ({len(caption)}/2200) ---\n{caption}\n---")
    if A.dry_run:
        return

    # ---- upload card, add the draft row ----
    source = f"monthly-thanks:{start:%Y-%m}"
    if get(f"content_calendar?select=id&metadata->>source=eq.{source}&deleted_at=is.null"):
        print(f"Already drafted: {MONTH} ({source}) exists, so nothing added (the 11:00 retry lands here)")
        return
    media_urls = []
    for i, f in enumerate(pngs, 1):
        path = f"monthly-thanks/{start:%Y-%m}-{i}.png"
        req = urllib.request.Request(f"{SB}/storage/v1/object/{E['SUPABASE_BUCKET']}/{path}", data=open(f, "rb").read(), method="POST",
                                     headers={**H, "Content-Type": "image/png", "x-upsert": "true"})
        urllib.request.urlopen(req, timeout=60)
        media_urls.append(f"{SB}/storage/v1/object/public/{E['SUPABASE_BUCKET']}/{path}")
    media = media_urls[0]
    post_day = end + dt.timedelta(days=1)  # the 2nd, house slot 12:07 UTC
    row = {"title": f"Organiser thank-you · {MONTH}", "content_type": "post", "status": "draft",
           "scheduled_for": f"{post_day.isoformat()}T12:07:00+00:00", "primary_content": caption, "media_urls": media_urls,
           "mentions": [o["handle"] for o in new + back if o["handle"]][:MAX_MENTIONS],
           "metadata": {"source": source, "campaign": "monthly-thanks", "channels": ["instagram", "facebook"],
                        "new": [o["name"] for o in new], "returning": [o["name"] for o in back]}}
    req = urllib.request.Request(f"{SB}/rest/v1/content_calendar", data=json.dumps(row).encode(), method="POST",
                                 headers={**H, "Content-Type": "application/json", "Prefer": "return=representation"})
    with urllib.request.urlopen(req, timeout=60) as r:
        rid = json.load(r)[0]["id"]

    tg = E.get("TELEGRAM_BOT_TOKEN")
    if tg:
        note = (f"Organiser thank-you for {MONTH} is ready as a DRAFT ({len(new)} new, {len(back)} returning).\n"
                f"Check the names (first-timers are matched on the organiser's name, so a renamed organiser can show as new).\n"
                + (f"Check these names, they look like raw input: {', '.join(odd)}.\n" if odd else "")
                + f"Then set it to Scheduled in Comms admin before {post_day:%a %d %b} 12:07 UTC to post to Instagram and Facebook.\n"
                f"https://comms.blkoutuk.com/admin/content  (row {rid})")
        for method, payload in (("sendPhoto", {"chat_id": E["TELEGRAM_CHAT_ID"], "photo": media, "caption": note[:1000]}),
                                ("sendMessage", {"chat_id": E["TELEGRAM_CHAT_ID"], "text": caption, "disable_web_page_preview": True})):
            try:
                urllib.request.urlopen(urllib.request.Request(f"https://api.telegram.org/bot{tg}/{method}", data=json.dumps(payload).encode(),
                                                              headers={"Content-Type": "application/json"}), timeout=30)
            except urllib.error.URLError as e:
                print("telegram failed:", e)
    print(f"draft row {rid}, card {media}")


main()
