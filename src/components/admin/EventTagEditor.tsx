import { useState } from 'react';
import { X, Plus } from 'lucide-react';
import { meaningfulTags, type TagModel } from '@/lib/tagSuggestions';

/**
 * Tags on one event in moderation: what it has, what earlier decisions suggest, and a box for
 * anything new. Approval needs at least one tag (Rob, 13 Dec 2026). Every change saves at once.
 */
interface Props {
  event: { id: string; title: string; description: string | null; organizer: string | null; tags: string[] | null };
  model: TagModel | null;
  busy: boolean;
  onChange: (tags: string[]) => void;
}

export function EventTagEditor({ event, model, busy, onChange }: Props) {
  const [draft, setDraft] = useState('');
  const tags = event.tags || [];
  const shown = meaningfulTags(tags);
  const suggestions = model ? model.suggest(event, 8) : [];
  const listId = `tag-vocab-${event.id}`;

  const add = (raw: string) => {
    const t = raw.trim();
    if (!t || tags.some((x) => x.toLowerCase() === t.toLowerCase())) return;
    // Use the spelling earlier listings used, so "Fringe! 2026" stays one tag.
    const known = model?.vocabulary.find((v) => v.toLowerCase() === t.toLowerCase());
    onChange([...tags, known || t]);
  };
  const remove = (t: string) => onChange(tags.filter((x) => x !== t));

  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-xs font-semibold ${shown.length ? 'text-gray-500' : 'text-red-600'}`}>
          {shown.length ? 'Tags:' : 'Tag it to approve:'}
        </span>
        {shown.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 px-2 py-1 bg-blkout-100 text-blkout-700 rounded text-xs">
            {t}
            <button onClick={() => remove(t)} disabled={busy} title={`Remove ${t}`} className="hover:text-red-600 disabled:opacity-50">
              <X size={12} />
            </button>
          </span>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            add(draft);
            setDraft('');
          }}
          className="inline-flex"
        >
          <input
            list={listId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
            placeholder="add a tag…"
            className="w-36 px-2 py-1 text-xs border border-gray-300 rounded focus:outline-none focus:border-blkout-600"
          />
          <datalist id={listId}>
            {(model?.vocabulary || []).slice(0, 200).map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
        </form>
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <span className="text-xs text-gray-400">Suggested:</span>
          {suggestions.map((s) => (
            <button
              key={s.tag}
              onClick={() => add(s.tag)}
              disabled={busy}
              title={s.why}
              className="inline-flex items-center gap-1 px-2 py-1 border border-dashed border-gray-300 text-gray-600 rounded text-xs hover:border-blkout-600 hover:text-blkout-700 disabled:opacity-50"
            >
              <Plus size={11} /> {s.tag} <span className="text-gray-400">· {s.why}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
