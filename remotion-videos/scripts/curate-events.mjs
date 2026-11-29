#!/usr/bin/env node
// AIvor events digest curator, "BLKOUT What's On" (spec:
// ~/blkout/projects/aivor-media/docs/events-digest-spec-2026-10-24.md).
//
// Reads gatherings_live (approved, complete, upcoming; never `events` directly) for the
// window Friday → the following Thursday, picks up to three by the spec's rules (section 4)
// and writes props/events-YYYY-Wnn.json for the existing AIvor render chain.
// Zero or one item → the "add yours" edition, never a skipped week. Never pads.
// Also reports whether a BLKOUT-hosted gathering 8–14 days out is due a special edition (5a).
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(import.meta.dirname, "..");
const NEVER_LIST_URL =
  "https://raw.githubusercontent.com/BLKOUTUK/black-qtipoc-events-calendar/main/scripts/places/never-list.json";
const EVENTS_SITE = "https://events.blkoutuk.com";
const PLATFORM_ENV = process.env.BLKOUT_PLATFORM_ENV || "/home/robbe/blkout/platform/.env";

async function loadEnv(envPath) {
  try {
    const text = await readFile(envPath, "utf8");
    for (const line of text.split("\n")) {
      const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^"|"$/g, "");
    }
  } catch {}
}
await loadEnv(PLATFORM_ENV);

const { values: args } = parseArgs({
  options: {
    "run-date": { type: "string" }, // YYYY-MM-DD, the Thursday it runs; default today
    out: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
  strict: true,
});

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
// Read-only use: the anon key when present (local), else the CI service key.
const KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SUPABASE_URL || !KEY) {
  console.error("FAILED: SUPABASE_URL and a key are required");
  process.exit(1);
}

// ---- dates (UK calendar days; times compared as strings) ----
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (date, n) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d);
};
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
const runDate = args["run-date"] || new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
// The coming Friday (the run date itself if it is a Friday) → the Thursday after.
const from = addDays(runDate, (5 - weekday(runDate) + 7) % 7);
const to = addDays(from, 6);
const isWeekend = (date) => [5, 6, 0].includes(weekday(date));

function isoWeekTag(date) {
  const d = new Date(`${date}T00:00:00Z`);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return { tag: `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`, week };
}
const { tag: weekTag, week } = isoWeekTag(from);
const short = (date, opts) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });

// ---- data ----
async function rest(path) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!r.ok) throw new Error(`gatherings_live read ${r.status} ${await r.text()}`);
  return r.json();
}
const cols = "id,title,description,date,start_time,end_date,location,virtual_link,organizer,cost,url,image_url,tags";
const inWindow = await rest(`gatherings_live?select=${cols}&date=gte.${from}&date=lte.${to}&order=date.asc,start_time.asc.nullslast`);
// A thin week looks further ahead rather than going out with one event (Rob, 6 Nov 2026: "I'd like 3 events with a little diversity").
const LOOKAHEAD_DAYS = 21;
const ahead = await rest(`gatherings_live?select=${cols}&date=gt.${to}&date=lte.${addDays(to, LOOKAHEAD_DAYS)}&order=date.asc,start_time.asc.nullslast`);

let never = [];
try {
  const r = await fetch(NEVER_LIST_URL);
  if (r.ok) never = (await r.json()).never || [];
  else throw new Error(String(r.status));
} catch (e) {
  console.error(`FAILED: never-list unavailable (${e.message}); refusing to curate without it`);
  process.exit(1);
}
const banned = (g) => never.some((n) => `${g.title} ${g.organizer} ${g.location}`.toLowerCase().includes(String(n.match).toLowerCase()));

const isTest = (g) => /^test$/i.test(String(g.organizer).trim()) || /health check/i.test(g.title) || /(^|\.)example\.com/i.test(g.url || "");
const isBlkout = (g) => /\bblkout\b/i.test(g.organizer || "");
const online = (g) => Boolean(g.virtual_link) || /^(zoom|online|virtual)\b/i.test(String(g.location).trim());
const eligible = (list) => list.filter((g) => !banned(g) && !isTest(g)).filter((g) => !online(g) || g.virtual_link);
// Stays on the site, left out of this edition's video (Rob, 6 Nov 2026: W45 line-up B).
const LEFT_OUT = new Set(["01173bf2-0c68-48b1-a20c-e0ec5e141638"]);
const pool = eligible(inWindow).filter((g) => !LEFT_OUT.has(g.id));

const clean = (s) => String(s || "").replace(/<[^>]*>/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();

// ---- for us, by us (Rob, 26 Oct 2026: "it should lean into for-us-by-us events") ----
// Tier 1: BLKOUT, an organiser the Places directory records as centring Black queer men or
// Black LGBTQ people, or a listing that says it is for Black queer people. Tier 2: a listing
// that says QTIPOC / people of colour. Nothing else goes in the video (it stays on the site).
// A Place's "qtipoc" label is not used: it includes broad LGBTQ+ youth services.
const PLACES_URL = "https://raw.githubusercontent.com/BLKOUTUK/black-qtipoc-events-calendar/main/src/data/places.ts";
let ourPlaces = [];
try {
  const r = await fetch(PLACES_URL);
  if (!r.ok) throw new Error(String(r.status));
  const text = await r.text();
  const all = JSON.parse(text.slice(text.indexOf("= [") + 2, text.indexOf("\n];") + 2));
  ourPlaces = all
    .filter((p) => ["black-queer-men", "black-lgbtq"].includes(p.centres))
    // "AfroYanga (Itura Events)" → "afroyanga", "itura events"; short names would match too much.
    .flatMap((p) => p.name.toLowerCase().split(/\s*[()]\s*/).map((n) => n.trim()))
    .filter((n) => n.length >= 6);
} catch (e) {
  console.error(`FAILED: Places directory unavailable (${e.message}); choosing on the listings' own words only`);
}
const lower = (g) => `${g.title} ${g.organizer} ${clean(g.description)}`.toLowerCase();
const BLACK_QUEER = /\bblack (queer|gay|bi|trans|lgbt\w*|qtipoc|men who)|\b(lgbt\w*|queer|gay) (africans?|caribbeans?|black)|\bafrican lgbt|\bdl men\b|\bblack[^.]{0,40}\b(queer|gay|lgbt\w*|bi men|trans)\b/i;
const QTIPOC = /\b(qtipoc|qtpoc|qtbipoc|people of colou?r|poc|global majority)\b/i;
// Ours though the listing doesn't say so (Rob, 6 Nov 2026, The Boy Is Mine: "black promoter and djs, playing black music... it qualifies").
const OUR_NIGHTS = /^the boy is mine\b/i;
function tier(g) {
  const text = lower(g);
  // Directory names count only in the title or organiser: a description can name a partner
  // or speaker ("…with African Rainbow Family") without the event being theirs.
  const whose = `${g.title} ${g.organizer}`.toLowerCase();
  if (isBlkout(g) || BLACK_QUEER.test(text) || OUR_NIGHTS.test(g.title) || ourPlaces.some((n) => whose.includes(n))) return 1;
  if (QTIPOC.test(text)) return 2;
  return 3;
}

// ---- section 4: ours first, then weekend first, then date and time; spread across places; BLKOUT leads ----
const ordered = [...pool].filter((g) => tier(g) < 3).sort((a, b) =>
  (tier(a) - tier(b)) || (isWeekend(b.date) - isWeekend(a.date)) || a.date.localeCompare(b.date) || String(a.start_time || "99").localeCompare(String(b.start_time || "99")));
const placeKey = (g) => String(online(g) ? `online:${g.organizer}` : g.location).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 3).join(" ");
const picked = [];
const lead = ordered.find(isBlkout);
if (lead) picked.push(lead);
for (const g of ordered) {
  if (picked.length >= 3) break;
  if (picked.includes(g)) continue;
  const clash = picked.some((p) => placeKey(p) === placeKey(g) || p.organizer === g.organizer);
  const others = ordered.filter((o) => !picked.includes(o) && o !== g && !picked.some((p) => placeKey(p) === placeKey(o) || p.organizer === o.organizer));
  if (clash && others.length) continue; // a third option exists from somewhere else
  picked.push(g);
}

// ---- props ----
const slug = (t) => t.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/g, "");
const utm = (campaign) => new URLSearchParams({ utm_source: "video", utm_medium: "reel", utm_campaign: campaign }).toString();
const campaign = `events-digest-${weekTag}`;
const pageUrl = (g) => `${EVENTS_SITE}/e/${g.id}/${slug(g.title)}?${utm(campaign)}`;

function hookFor(g) {
  // One hook line from the listing's own words: its first sentence, never the full blurb,
  // and no price unless it's free. Falls back to the plain facts.
  const first = clean(g.description).split(/(?<=[.!?])\s+/)[0] || "";
  let hook = first.length >= 20 && first.length <= 120 ? first : first.length > 120 ? first.slice(0, 117).replace(/\s+\S*$/, "") + "…" : "";
  if (!hook) hook = `${g.organizer}${online(g) ? ", online" : `, ${String(g.location).split(",")[0]}`}.`;
  if (/^free\b/i.test(String(g.cost || "").trim()) && !/free/i.test(hook)) hook = /[…!?]$/.test(hook) ? `${hook} Free.` : `${hook.replace(/\.$/, "")}. Free.`;
  return hook.slice(0, 180);
}
// A word or two on what the gathering offers (Rob, 26 Oct: the script named events without
// saying what they were). Read from the listing's own title and description; first match wins,
// and no match means nothing is said rather than a guess.
const KINDS = [
  [/\b(march|rally|vigil|protest)\b/i, "a march"],
  [/\b(hiv|sti|sexual health|condoms)\b/i, "sexual health testing and advice"],
  [/narcotics anonymous|\bpeer support\b|support group|recovery/i, "a peer support meeting"],
  [/\bconference\b/i, "a conference"],
  [/\b(destination|getaway|weekend away|holiday)\b/i, "a weekend away"],
  [/\b(screening|film|documentary|cinema)\b/i, "a screening"],
  [/\b(workshop|craft|crafty|clay|stitch\w*|painting|making)\b/i, "a craft session"],
  [/\bin conversation\b/i, "a conversation"],
  [/\b(meetup|meet-up|social group)\b/i, "a meetup"],
  [/\b(writers?|writing|poetry|book club)\b/i, "a writing group"],
  [/\b(somatic|yoga|movement|meditation)\b/i, "a rest and movement session"],
  [/\b(club night|dance|dj|djs|party|bash|amapiano|dancehall|house music|rave)\b/i, "a night out"],
  [/\bcelebrat/i, "a celebration"],
  [/\b(talk|panel|discussion|town hall)\b/i, "a conversation"],
  [/\b(performance|theatre|cabaret|drag|gig|concert)\b/i, "a performance"],
  [/\bexhibition\b/i, "an exhibition"],
];
function kindFor(g) {
  const text = `${clean(g.title)} ${clean(g.description)}`;
  const adults = (g.tags || []).some((t) => /^(18\+|adults only|over 18)$/i.test(t));
  const hit = adults ? [null, "an adults-only night"] : KINDS.find(([re]) => re.test(text));
  if (!hit) return null;
  let kind = hit[1];
  if (/^free\b/i.test(String(g.cost || "").trim())) kind = kind.replace(/^(a|an) /, "a free ").replace(/^(?!a free )/, "free ");
  // Who it's for, when the listing says so plainly ("for LGBT Africans, asylum seekers…").
  const forWhom = clean(g.description).split(/(?<=[.!?])\s+/)[0].match(/\bfor ((?:[A-Z][\w+-]*|LGBT\w*|queer|trans|black|gay|bi)[^,.;:!?]{0,50})/);
  // Kept to a few words, cut at the first clause that runs on ("aged 16+ to connect…").
  const who = forWhom && forWhom[1].split(/\s(?:to|aged|at|on|who|from|in|across|with)\s/)[0].split(" ").slice(0, 9).join(" ");
  if (who && /lgbt|queer|trans|black|gay|bi\b|men|women|people|african|caribbean/i.test(who)) kind += ` for ${who.trim()}`;
  return kind;
}

// Fill a thin week from the weeks ahead, soonest first, preferring a different kind of gathering
// from those already picked: all kinds of night out count as one kind.
const sortOf = (g) => (/night/.test(kindFor(g) || "") ? "night" : kindFor(g) || g.id);
const later = eligible(ahead).filter((g) => tier(g) < 3).sort((a, b) => a.date.localeCompare(b.date));
for (const g of later) {
  if (picked.length >= 3) break;
  if (picked.includes(g) || picked.some((p) => sortOf(p) === sortOf(g))) continue;
  picked.push(g);
}
for (const g of later) {
  if (picked.length >= 3) break;
  if (!picked.includes(g)) picked.push(g);
}
const dateWord = (g) => (g.date > to ? short(g.date, { weekday: "long", day: "numeric", month: "long" }) : short(g.date, { weekday: "long" }));
const dayLabel = (g) => `${dateWord(g)}${g.start_time ? ` ${(() => { let [h, m] = g.start_time.split(":").map(Number); const p = h >= 12 ? "pm" : "am"; h = h % 12 || 12; return m ? `${h}.${String(m).padStart(2, "0")}${p}` : `${h}${p}`; })()}` : ""}`;

// Organisers' Instagram handles, so captions can tag them (Rob, 29 Nov 2026: tell organisers we feature them).
// From the listing ("From @x on Instagram", "(@x)") or the organiser watchlist. The watchlist is service-role
// only: with the anon key (local runs) it comes back empty and only listing handles are used.
const watch = await rest("event_watchlist?select=handle,name&platform=eq.instagram&active=eq.true").catch(() => []);
const squash = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const instagramFor = (g) => {
  const m = `${g.organizer || ""} ${g.description || ""}`.match(/(?:From @|\(@)([A-Za-z0-9_.]{2,30})/);
  if (m) return m[1].replace(/\.$/, "");
  const o = squash(g.organizer);
  const w = o && (Array.isArray(watch) ? watch : []).find((x) => { const n = squash(x.name); return n && (o === n || (n.length >= 6 && o.includes(n)) || (o.length >= 6 && n.includes(o))); });
  return w ? w.handle : null;
};

const addYours = picked.length <= 1;
const teases = picked.map((g, i) => ({
  // A trailing bracket adds a second line that pushes the description under AIvor's picture.
  title: clean(g.title).replace(/\s*\([^)]*\)\s*$/, "").slice(0, 80),
  hook: `${dayLabel(g)}. ${hookFor(g)}`.slice(0, 180),
  url: pageUrl(g),
  ...(g.image_url ? { thumbnail: g.image_url } : {}),
  rank: i + 1,
  // For the spoken script (weekly-render.mjs); not part of the on-screen schema.
  // Brackets and "·" dropped: downstream reads up to the first comma, and speaks it.
  where: online(g) ? "online" : String(g.location).replace(/\s*\([^)]*\)/g, "").replace(/\s*·\s*/g, ", ").replace(/^secret location/i, "a secret location"),
  ...(kindFor(g) ? { kind: kindFor(g) } : {}),
  blkout: isBlkout(g),
  ...(instagramFor(g) ? { instagram: instagramFor(g) } : {}),
}));
if (addYours) {
  teases.push({
    title: "Your night, here",
    hook: "Running something for Black queer people? Add it, and we'll help people find it.",
    url: `${EVENTS_SITE}/add?${utm(campaign)}`,
    rank: teases.length + 1,
  });
}

const props = {
  property: "ivor-events",
  title: addYours ? "Add yours" : "What's on",
  intro: addYours ? "My dear friends, the week is quiet, and that's where you come in." : "My dear friends, the weekend has plans for you.",
  teases,
  cta: {
    text: addYours ? "Add your night at" : "Everything's at",
    url: `${EVENTS_SITE}/${addYours ? "add" : "gatherings"}?${utm(campaign)}`,
    spokenUrl: "events dot blkoutuk dot com",
    displayUrl: "events.blkoutuk.com",
  },
  avatarVideo: "assets/ivor-avatar.mp4",
  bgMusic: false,
  durationSeconds: addYours ? 25 : 28,
  showName: "BLKOUT What's On",
  weekLabel: `Week ${week}`,
  dateRangeFrom: short(from, { day: "numeric", month: "long" }),
  dateRangeTo: short(to, { day: "numeric", month: "long", year: "numeric" }),
  tickerText: "Gatherings chosen from our community listings · Add yours at events.blkoutuk.com",
  weekNumber: week,
};

// ---- special edition (5a): a BLKOUT gathering 8–14 days after the run date ----
const special = (await rest(`gatherings_live?select=id,title,date,url&date=gte.${addDays(runDate, 8)}&date=lte.${addDays(runDate, 14)}`))
  .filter(isBlkout)
  .map((g) => ({ ...g, renders: !/^https?:\/\/(www\.)?events\.blkoutuk\.com\/?(\?.*)?$/.test(g.url || ""), page: pageUrl(g) }));

const out = resolve(ROOT, args.out || `props/events-${weekTag}.json`);
console.log(`Window ${from} → ${to} (${weekTag}): ${inWindow.length} in gatherings_live, ${pool.length} eligible, ${ordered.length} for us by us, ${picked.length} picked${addYours ? " → ADD-YOURS edition" : ""}`);
for (const g of pool) console.log(`    tier ${tier(g)}: ${g.title}`);
for (const t of teases) console.log(`  ${t.rank}. ${t.title} — ${t.hook}`);
for (const s of special) console.log(`  SPECIAL EDITION due: ${s.title} (${s.date})${s.renders ? "" : " — FAILED: its link is the events homepage; Rob needs to give the real page"}`);
if (args["dry-run"]) {
  console.log(JSON.stringify(props, null, 2));
} else {
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify(props, null, 2) + "\n");
  console.log(`props: ${out}`);
}
