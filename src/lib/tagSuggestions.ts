/**
 * Tag suggestions for event moderation (Rob, 13 Dec 2026: tags required at approval, suggested,
 * learning from earlier answers). No AI and no new table: every approved event is an earlier
 * answer, so each approval teaches the next suggestion.
 *
 * Score per tag:
 *  - the same organiser's earlier tags (strongest: "last time you tagged them …")
 *  - the tag's own words in this event's title or description ("quiz", "workshop")
 *  - words that earlier events carrying the tag also had in their titles (learned)
 * System tags (confidence:*, community-submitted, extension) are never suggested and never
 * count towards the requirement. 18+ has its own button.
 */

export interface TaggedEvent {
  title: string;
  description?: string | null;
  organizer?: string | null;
  tags: string[] | null;
}

export interface Suggestion {
  tag: string;
  why: string;
}

const SYSTEM_TAG = /^(confidence:|community-submitted$|extension$)/i;
const ADULT_TAGS = ['18+', 'adults only', 'adult', '18 plus', 'over 18', 'kink', 'fetish', 'play party', 'nsfw'];

// Words too common in event titles to say anything about a tag.
const STOP = new Set(
  'the a an and of in on at to for with from by is are be your our you we my x & - | tickets ticket event events london uk night day 2025 2026 2027 edition presents feat ft vs part session'
    .split(' '),
);

export function isSystemTag(tag: string): boolean {
  return SYSTEM_TAG.test(tag.trim());
}

/** Tags that satisfy "this event has been tagged": not system tags, not the 18+ marker. */
export function meaningfulTags(tags: string[] | null | undefined): string[] {
  return (tags || []).filter((t) => t.trim() && !isSystemTag(t) && !ADULT_TAGS.includes(t.trim().toLowerCase()));
}

function words(text: string | null | undefined): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/<[^>]*>/g, ' ')
    .split(/[^a-z0-9+]+/)
    .filter((w) => w.length > 2 && !STOP.has(w));
}

export function organiserKey(name: string | null | undefined): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9+ ]+/g, ' ')
    .replace(/\b(uk|cic|ltd|limited|inc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Spelling the history uses most for each tag, keyed lower-case ("Fringe! 2026", "lgbtq"). */
function canonical(history: TaggedEvent[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const e of history) {
    for (const t of meaningfulTags(e.tags)) {
      const k = t.trim().toLowerCase();
      const m = counts.get(k) || new Map<string, number>();
      m.set(t.trim(), (m.get(t.trim()) || 0) + 1);
      counts.set(k, m);
    }
  }
  const out = new Map<string, string>();
  counts.forEach((m, k) => out.set(k, [...m.entries()].sort((a, b) => b[1] - a[1])[0][0]));
  return out;
}

export interface TagModel {
  vocabulary: string[]; // every tag used before, most used first
  suggest: (event: TaggedEvent, limit?: number) => Suggestion[];
}

export function buildTagModel(history: TaggedEvent[]): TagModel {
  const spell = canonical(history);
  const tagCount = new Map<string, number>();
  const tagWords = new Map<string, Map<string, number>>(); // tag -> title word -> count
  const byOrganiser = new Map<string, Map<string, number>>();

  for (const e of history) {
    const tags = meaningfulTags(e.tags).map((t) => t.trim().toLowerCase());
    if (!tags.length) continue;
    const ws = new Set(words(e.title));
    const org = organiserKey(e.organizer);
    for (const t of tags) {
      tagCount.set(t, (tagCount.get(t) || 0) + 1);
      const m = tagWords.get(t) || new Map<string, number>();
      ws.forEach((w) => m.set(w, (m.get(w) || 0) + 1));
      tagWords.set(t, m);
      if (org) {
        const om = byOrganiser.get(org) || new Map<string, number>();
        om.set(t, (om.get(t) || 0) + 1);
        byOrganiser.set(org, om);
      }
    }
  }

  const vocabulary = [...tagCount.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => spell.get(t) || t);

  const suggest = (event: TaggedEvent, limit = 8): Suggestion[] => {
    const have = new Set((event.tags || []).map((t) => t.trim().toLowerCase()));
    const titleWords = new Set(words(event.title));
    const allWords = new Set([...titleWords, ...words(event.description)]);
    const scores = new Map<string, { score: number; why: string }>();
    const add = (t: string, s: number, why: string) => {
      if (have.has(t)) return;
      const cur = scores.get(t);
      if (!cur) scores.set(t, { score: s, why });
      else {
        cur.score += s;
        if (s > 2) cur.why = why; // the strongest reason wins the label
      }
    };

    const org = organiserKey(event.organizer);
    const orgTags = org ? byOrganiser.get(org) : undefined;
    orgTags?.forEach((n, t) => add(t, 5 + n, `used for ${event.organizer?.trim()} before`));

    tagCount.forEach((n, t) => {
      const tagWordsOwn = words(t.replace(/^type:/, ''));
      if (tagWordsOwn.length && tagWordsOwn.every((w) => allWords.has(w))) add(t, 4, 'in the listing');
      const learned = tagWords.get(t)!;
      let hits = 0;
      titleWords.forEach((w) => {
        const c = learned.get(w) || 0;
        if (c >= 2) hits += c / n; // share of this tag's events whose titles had the word
      });
      if (hits > 0) add(t, Math.min(3, hits * 3), 'like earlier listings');
    });

    return [...scores.entries()]
      .filter(([, v]) => v.score >= 1)
      .sort((a, b) => b[1].score - a[1].score || (tagCount.get(b[0]) || 0) - (tagCount.get(a[0]) || 0))
      .slice(0, limit)
      .map(([t, v]) => ({ tag: spell.get(t) || t, why: v.why }));
  };

  return { vocabulary, suggest };
}
