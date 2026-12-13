
import { useState, useEffect, useMemo } from 'react';
import { Layout } from '@/components/layout/Layout';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  Calendar,
  MapPin,
  Clock,
  User,
  Check,
  X,
  Eye,
  ExternalLink,
  Filter,
  Loader2,
  AlertCircle
} from 'lucide-react';
import { EventTagEditor } from '@/components/admin/EventTagEditor';
import { buildTagModel, meaningfulTags, type TaggedEvent } from '@/lib/tagSuggestions';

interface Event {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  location: string | null;
  virtual_link: string | null;
  organizer: string | null;
  organizer_id: string | null;
  cost: string | null;
  registration_required: boolean | null;
  capacity: number | null;
  status: string;
  source: string | null;
  tags: string[] | null;
  url: string | null;
  created_at: string;
}

interface Opening {
  id: string;
  title: string;
  organisation: string | null;
  kind: string | null;
  beat: string | null;
  summary: string | null;
  open_to: string | null;
  pay: string | null;
  location: string | null;
  url: string | null;
  deadline: string | null;
  found_by: string | null;
  status: string;
  source: string | null;
  submitted_at: string;
}

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';
type ContentType = 'events' | 'openings' | 'images';

// A picture the events-calendar image finder took from an event's own page, waiting for a
// person to say it really is that event (Rob, 25 Oct 2026). Approving sets the event's image.
interface ImageCandidate {
  id: string;
  event_id: string;
  source_page: string;
  stored_url: string;
  width: number | null;
  height: number | null;
  found_at: string;
  events: { title: string; date: string | null; organizer: string | null; url: string | null } | null;
}

// The events-calendar app owns the openings table and its moderation API —
// both endpoints accept any valid Supabase session bearer token (same auth
// project), so this reuses proven, already-working infrastructure instead of
// re-deriving RLS access to a third table from scratch.
const EVENTS_CALENDAR_API = 'https://events.blkoutuk.com';

export function EventModeration() {
  const [contentType, setContentType] = useState<ContentType>('events');
  const [events, setEvents] = useState<Event[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('pending');
  const [expandedEvent, setExpandedEvent] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Earlier approved events: what the tag suggestions learn from. Grows as you approve.
  const [tagHistory, setTagHistory] = useState<TaggedEvent[]>([]);
  const tagModel = useMemo(() => (tagHistory.length ? buildTagModel(tagHistory) : null), [tagHistory]);

  const [openings, setOpenings] = useState<Opening[]>([]);
  const [openingsLoading, setOpeningsLoading] = useState(true);
  const [openingsError, setOpeningsError] = useState<string | null>(null);
  const [expandedOpening, setExpandedOpening] = useState<string | null>(null);
  const [openingActionLoading, setOpeningActionLoading] = useState<string | null>(null);

  const [images, setImages] = useState<ImageCandidate[]>([]);
  const [imagesLoading, setImagesLoading] = useState(true);
  const [imagesError, setImagesError] = useState<string | null>(null);
  const [imageActionLoading, setImageActionLoading] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState<string | null>(null);

  useEffect(() => {
    if (contentType === 'events') {
      fetchEvents();
    } else if (contentType === 'openings') {
      fetchOpenings();
    } else {
      fetchImages();
    }
  }, [contentType, statusFilter]);

  // Fetch the openings count once on mount too, so the tab badge is accurate
  // before the tab has ever been clicked.
  useEffect(() => {
    supabase
      .from('events')
      .select('title, description, organizer, tags')
      .eq('status', 'approved')
      .then(({ data }) => setTagHistory((data as TaggedEvent[]) || []));
    fetchOpenings();
    fetchImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fetchEvents = async () => {
    if (!isSupabaseConfigured()) {
      setError('Supabase not configured');
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      let query = supabase
        .from('events')
        .select('*')
        .order('created_at', { ascending: false });

      if (statusFilter !== 'all') {
        query = query.eq('status', statusFilter);
      }

      const { data, error: fetchError } = await query;

      if (fetchError) throw fetchError;
      setEvents(data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch events');
    } finally {
      setIsLoading(false);
    }
  };

  const updateEventStatus = async (eventId: string, newStatus: 'approved' | 'rejected') => {
    const target = events.find(e => e.id === eventId);
    if (newStatus === 'approved' && target && meaningfulTags(target.tags).length === 0) {
      alert('Add at least one tag before approving.');
      return;
    }
    setActionLoading(eventId);
    try {
      const { error: updateError } = await supabase
        .from('events')
        .update({ status: newStatus })
        .eq('id', eventId);

      if (updateError) throw updateError;

      // A newly approved event gets looked at for a picture straight away; anything found
      // lands in the Images tab. Fire and forget: the nightly pass catches any miss.
      if (newStatus === 'approved') {
        if (target) setTagHistory(prev => [...prev, target]); // the next suggestion learns from this one
        imageRequest({ action: 'scan' }).then(() => fetchImages()).catch(() => {});
      }

      // Update local state
      setEvents(prev => prev.map(event =>
        event.id === eventId ? { ...event, status: newStatus } : event
      ));
    } catch (err) {
      alert(`Failed to update event: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setActionLoading(null);
    }
  };

  // Adults-only: the events site shows the bold 18+ banner on any event carrying one of these
  // tags (GatheringCard.tsx). '18+' is the one we add; switching off removes them all.
  const ADULTS_ONLY_TAGS = ['18+', 'adults only', 'adult', '18 plus', 'over 18', 'kink', 'fetish', 'play party', 'nsfw'];
  const isAdultsOnly = (event: Event) => (event.tags || []).some(t => ADULTS_ONLY_TAGS.includes(t.toLowerCase()));

  const saveTags = async (event: Event, tags: string[]) => {
    setActionLoading(event.id);
    try {
      const { data, error: updateError } = await supabase
        .from('events')
        .update({ tags })
        .eq('id', event.id)
        .select('id, tags');
      if (updateError) throw updateError;
      if (!data || data.length !== 1) throw new Error('the change was not saved');
      setEvents(prev => prev.map(e => (e.id === event.id ? { ...e, tags: data[0].tags } : e)));
    } catch (err) {
      alert(`Failed to save tags: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setActionLoading(null);
    }
  };

  const toggleAdultsOnly = async (event: Event) => {
    setActionLoading(event.id);
    try {
      const tags = isAdultsOnly(event)
        ? (event.tags || []).filter(t => !ADULTS_ONLY_TAGS.includes(t.toLowerCase()))
        : [...(event.tags || []), '18+'];
      const { data, error: updateError } = await supabase
        .from('events')
        .update({ tags })
        .eq('id', event.id)
        .select('id, tags');
      if (updateError) throw updateError;
      if (!data || data.length !== 1) throw new Error('the change was not saved');
      setEvents(prev => prev.map(e => (e.id === event.id ? { ...e, tags: data[0].tags } : e)));
    } catch (err) {
      alert(`Failed to change 18+: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setActionLoading(null);
    }
  };

  const fetchOpenings = async () => {
    setOpeningsLoading(true);
    setOpeningsError(null);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setOpeningsError('Sign in required');
        setOpenings([]);
        return;
      }

      const response = await fetch(`${EVENTS_CALENDAR_API}/api/pending-openings`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to fetch openings');
      }

      setOpenings(result.openings || []);
    } catch (err) {
      setOpeningsError(err instanceof Error ? err.message : 'Failed to fetch openings');
    } finally {
      setOpeningsLoading(false);
    }
  };

  const updateOpeningStatus = async (openingId: string, action: 'approve' | 'reject') => {
    setOpeningActionLoading(openingId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Sign in required');

      const response = await fetch(`${EVENTS_CALENDAR_API}/api/moderate-opening`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ id: openingId, action }),
      });
      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(result.error || 'Failed to update opening');
      }

      // The moderation queue only ever lists pending items — once acted on,
      // it drops out of this view (mirrors events-calendar's own dashboard).
      setOpenings(prev => prev.filter(o => o.id !== openingId));
    } catch (err) {
      alert(`Failed to update opening: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setOpeningActionLoading(null);
    }
  };

  const imageRequest = async (body?: Record<string, unknown>) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) throw new Error('Sign in required');
    const response = await fetch(`${EVENTS_CALENDAR_API}/api/image-candidates`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Image request failed');
    return result;
  };

  const fetchImages = async () => {
    setImagesLoading(true);
    setImagesError(null);
    try {
      const result = await imageRequest();
      setImages(result.candidates || []);
    } catch (err) {
      setImagesError(err instanceof Error ? err.message : 'Failed to fetch images');
    } finally {
      setImagesLoading(false);
    }
  };

  const decideImage = async (id: string, action: 'approve' | 'reject') => {
    setImageActionLoading(id);
    try {
      await imageRequest({ id, action });
      setImages(prev => prev.filter(i => i.id !== id));
    } catch (err) {
      alert(`Failed to update image: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setImageActionLoading(null);
    }
  };

  const scanForImages = async () => {
    setScanning(true);
    setScanNote(null);
    try {
      const result = await imageRequest({ action: 'scan' });
      const checked = (result.outcomes || []).length;
      setScanNote(checked === 0
        ? 'Nothing to look at: every upcoming event has an image or one waiting here.'
        : `Looked at ${checked} event${checked === 1 ? '' : 's'}; found ${result.found} new picture${result.found === 1 ? '' : 's'}.`);
      await fetchImages();
    } catch (err) {
      setScanNote(`FAILED: ${err instanceof Error ? err.message : 'scan failed'}`);
    } finally {
      setScanning(false);
    }
  };

  const formatDeadline = (dateStr: string | null) => {
    if (!dateStr) return 'Rolling';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  const statusCounts = {
    all: events.length,
    pending: events.filter(e => e.status === 'pending').length,
    approved: events.filter(e => e.status === 'approved').length,
    rejected: events.filter(e => e.status === 'rejected').length,
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return 'TBD';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    });
  };

  const formatTime = (timeStr: string | null) => {
    if (!timeStr) return '';
    // Handle both ISO datetime and time-only formats
    if (timeStr.includes('T')) {
      return new Date(timeStr).toLocaleTimeString('en-GB', {
        hour: '2-digit',
        minute: '2-digit'
      });
    }
    return timeStr;
  };

  return (
    <Layout>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-display font-bold text-gray-900">Event Moderation</h1>
            <p className="text-gray-600 mt-1">
              {contentType === 'events'
                ? 'Review and approve community events'
                : contentType === 'openings'
                  ? 'Review and approve openings — jobs, commissions, bursaries, funds'
                  : 'Pictures found on organisers’ own event pages. Approve only if it really is that event.'}
            </p>
          </div>
          <button
            onClick={contentType === 'events' ? fetchEvents : contentType === 'openings' ? fetchOpenings : fetchImages}
            className="btn-secondary flex items-center gap-2"
            disabled={contentType === 'events' ? isLoading : contentType === 'openings' ? openingsLoading : imagesLoading}
          >
            {(contentType === 'events' ? isLoading : contentType === 'openings' ? openingsLoading : imagesLoading)
              ? <Loader2 className="animate-spin" size={16} />
              : <Filter size={16} />}
            Refresh
          </button>
        </div>

        {/* Content Type Tabs */}
        <div className="flex gap-2 border-b border-gray-200">
          {([
            { key: 'events' as ContentType, label: 'Events' },
            { key: 'openings' as ContentType, label: `Openings (${openings.length})` },
            { key: 'images' as ContentType, label: `Images (${images.length})` },
          ]).map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setContentType(key)}
              className={`px-4 py-2 font-medium text-sm border-b-2 -mb-px transition-colors ${
                contentType === key
                  ? 'border-blkout-600 text-blkout-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {contentType === 'events' && (
        <>
        {/* Status Tabs */}
        <div className="flex flex-wrap gap-2">
          {(['all', 'pending', 'approved', 'rejected'] as StatusFilter[]).map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-4 py-2 rounded-lg font-medium text-sm transition-colors ${
                statusFilter === status
                  ? 'bg-blkout-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {status.charAt(0).toUpperCase() + status.slice(1)} ({statusCounts[status]})
            </button>
          ))}
        </div>

        {/* Error Message */}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-center gap-3">
            <AlertCircle className="text-red-500" size={20} />
            <p className="text-red-700">{error}</p>
          </div>
        )}

        {/* Events List */}
        {isLoading ? (
          <div className="text-center py-12">
            <Loader2 className="animate-spin mx-auto mb-4" size={48} />
            <p className="text-gray-600">Loading events...</p>
          </div>
        ) : events.length === 0 ? (
          <div className="text-center py-12 card">
            <Calendar size={48} className="mx-auto text-gray-400 mb-4" />
            <p className="text-gray-600 text-lg">No events found</p>
            <p className="text-gray-500 text-sm mt-2">
              {statusFilter !== 'all'
                ? `No events with status: ${statusFilter}`
                : 'No events in the system'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {events.map((event) => (
              <div
                key={event.id}
                className="bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-md transition-shadow"
              >
                {/* Event Header */}
                <div className="p-4 flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <span className={`px-2 py-1 rounded-full text-xs font-semibold ${
                        event.status === 'pending' ? 'bg-yellow-100 text-yellow-700' :
                        event.status === 'approved' ? 'bg-green-100 text-green-700' :
                        'bg-red-100 text-red-700'
                      }`}>
                        {event.status.toUpperCase()}
                      </span>
                      {event.source && (
                        <span className="text-xs text-gray-500">Source: {event.source}</span>
                      )}
                    </div>
                    <h3 className="text-lg font-semibold text-gray-900">{event.title}</h3>

                    <div className="mt-2 flex flex-wrap gap-4 text-sm text-gray-600">
                      <span className="flex items-center gap-1">
                        <Calendar size={14} />
                        {formatDate(event.date)}
                      </span>
                      {(event.start_time || event.end_time) && (
                        <span className="flex items-center gap-1">
                          <Clock size={14} />
                          {formatTime(event.start_time)}
                          {event.end_time && ` - ${formatTime(event.end_time)}`}
                        </span>
                      )}
                      {event.location && (
                        <span className="flex items-center gap-1">
                          <MapPin size={14} />
                          {event.location}
                        </span>
                      )}
                      {event.organizer && (
                        <span className="flex items-center gap-1">
                          <User size={14} />
                          {event.organizer}
                        </span>
                      )}
                    </div>
                    <EventTagEditor
                      event={event}
                      model={tagModel}
                      busy={actionLoading === event.id}
                      onChange={(tags) => saveTags(event, tags)}
                    />
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 ml-4">
                    <button
                      onClick={() => setExpandedEvent(expandedEvent === event.id ? null : event.id)}
                      className="p-2 text-gray-500 hover:text-blkout-600 hover:bg-gray-100 rounded-lg transition-colors"
                      title="View details"
                    >
                      <Eye size={20} />
                    </button>
                    {event.url && (
                      <a
                        href={event.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 text-gray-500 hover:text-blkout-600 hover:bg-gray-100 rounded-lg transition-colors"
                        title="Open original"
                      >
                        <ExternalLink size={20} />
                      </a>
                    )}
                    <button
                      onClick={() => toggleAdultsOnly(event)}
                      disabled={actionLoading === event.id}
                      className={`px-2 py-1 text-xs font-bold rounded-lg border transition-colors disabled:opacity-50 ${
                        isAdultsOnly(event)
                          ? 'bg-purple-600 border-purple-700 text-white hover:bg-purple-700'
                          : 'border-gray-300 text-gray-500 hover:bg-gray-100'
                      }`}
                      title={isAdultsOnly(event) ? 'Marked 18+: click to remove' : 'Mark as adults-only (18+)'}
                    >
                      18+
                    </button>
                    {event.status === 'pending' && (
                      <>
                        <button
                          onClick={() => updateEventStatus(event.id, 'approved')}
                          disabled={actionLoading === event.id || meaningfulTags(event.tags).length === 0}
                          className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                          title={meaningfulTags(event.tags).length === 0 ? 'Add at least one tag to approve' : 'Approve'}
                        >
                          {actionLoading === event.id ? (
                            <Loader2 className="animate-spin" size={20} />
                          ) : (
                            <Check size={20} />
                          )}
                        </button>
                        <button
                          onClick={() => updateEventStatus(event.id, 'rejected')}
                          disabled={actionLoading === event.id}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                          title="Reject"
                        >
                          <X size={20} />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Expanded Details */}
                {expandedEvent === event.id && (
                  <div className="border-t border-gray-200 p-4 bg-gray-50">
                    {event.description && (
                      <div className="mb-4">
                        <h4 className="font-semibold text-gray-700 mb-1">Description</h4>
                        <p className="text-gray-600 text-sm whitespace-pre-wrap">{event.description}</p>
                      </div>
                    )}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      {event.cost && (
                        <div>
                          <span className="text-gray-500">Cost:</span>
                          <p className="font-medium">{event.cost}</p>
                        </div>
                      )}
                      {event.capacity && (
                        <div>
                          <span className="text-gray-500">Capacity:</span>
                          <p className="font-medium">{event.capacity}</p>
                        </div>
                      )}
                      {event.registration_required !== null && (
                        <div>
                          <span className="text-gray-500">Registration:</span>
                          <p className="font-medium">{event.registration_required ? 'Required' : 'Not required'}</p>
                        </div>
                      )}
                      {event.virtual_link && (
                        <div>
                          <span className="text-gray-500">Virtual Link:</span>
                          <a href={event.virtual_link} target="_blank" rel="noopener noreferrer"
                            className="text-blkout-600 hover:underline block truncate">
                            {event.virtual_link}
                          </a>
                        </div>
                      )}
                    </div>
                    {event.tags && event.tags.length > 0 && (
                      <div className="mt-4">
                        <span className="text-gray-500 text-sm">Tags:</span>
                        <div className="flex flex-wrap gap-2 mt-1">
                          {event.tags.map((tag, idx) => (
                            <span key={idx} className="px-2 py-1 bg-blkout-100 text-blkout-700 rounded text-xs">
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        </>
        )}

        {contentType === 'openings' && (
        <>
        {/* Error Message */}
        {openingsError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-center gap-3">
            <AlertCircle className="text-red-500" size={20} />
            <p className="text-red-700">{openingsError}</p>
          </div>
        )}

        {/* Openings List — the queue only ever holds pending items; there is
            no approved/rejected browse view here (matches events-calendar's
            own moderation dashboard, which this reuses). */}
        {openingsLoading ? (
          <div className="text-center py-12">
            <Loader2 className="animate-spin mx-auto mb-4" size={48} />
            <p className="text-gray-600">Loading openings...</p>
          </div>
        ) : openings.length === 0 ? (
          <div className="text-center py-12 card">
            <Calendar size={48} className="mx-auto text-gray-400 mb-4" />
            <p className="text-gray-600 text-lg">No openings waiting</p>
            <p className="text-gray-500 text-sm mt-2">The queue is empty — nothing pending review.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {openings.map((opening) => (
              <div
                key={opening.id}
                className="bg-white rounded-xl border border-gray-200 overflow-hidden hover:shadow-md transition-shadow"
              >
                <div className="p-4 flex items-start justify-between">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <span className="px-2 py-1 rounded-full text-xs font-semibold bg-yellow-100 text-yellow-700">
                        PENDING
                      </span>
                      {opening.kind && (
                        <span className="px-2 py-1 rounded-full text-xs font-semibold bg-blkout-100 text-blkout-700">
                          {opening.kind.toUpperCase()}
                        </span>
                      )}
                      {opening.source && (
                        <span className="text-xs text-gray-500">Source: {opening.source}</span>
                      )}
                    </div>
                    <h3 className="text-lg font-semibold text-gray-900">{opening.title}</h3>
                    {opening.organisation && (
                      <p className="text-sm text-gray-600">{opening.organisation}</p>
                    )}

                    <div className="mt-2 flex flex-wrap gap-4 text-sm text-gray-600">
                      <span className="flex items-center gap-1">
                        <Calendar size={14} />
                        {opening.deadline ? `Closes ${formatDeadline(opening.deadline)}` : 'Rolling'}
                      </span>
                      {opening.pay && (
                        <span className="flex items-center gap-1">
                          {opening.pay}
                        </span>
                      )}
                      {opening.location && (
                        <span className="flex items-center gap-1">
                          <MapPin size={14} />
                          {opening.location}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-2 ml-4">
                    <button
                      onClick={() => setExpandedOpening(expandedOpening === opening.id ? null : opening.id)}
                      className="p-2 text-gray-500 hover:text-blkout-600 hover:bg-gray-100 rounded-lg transition-colors"
                      title="View details"
                    >
                      <Eye size={20} />
                    </button>
                    {opening.url && (
                      <a
                        href={opening.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-2 text-gray-500 hover:text-blkout-600 hover:bg-gray-100 rounded-lg transition-colors"
                        title="Open original"
                      >
                        <ExternalLink size={20} />
                      </a>
                    )}
                    <button
                      onClick={() => updateOpeningStatus(opening.id, 'approve')}
                      disabled={openingActionLoading === opening.id}
                      className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition-colors disabled:opacity-50"
                      title="Approve"
                    >
                      {openingActionLoading === opening.id ? (
                        <Loader2 className="animate-spin" size={20} />
                      ) : (
                        <Check size={20} />
                      )}
                    </button>
                    <button
                      onClick={() => updateOpeningStatus(opening.id, 'reject')}
                      disabled={openingActionLoading === opening.id}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                      title="Reject"
                    >
                      <X size={20} />
                    </button>
                  </div>
                </div>

                {/* Expanded Details */}
                {expandedOpening === opening.id && (
                  <div className="border-t border-gray-200 p-4 bg-gray-50">
                    {opening.summary && (
                      <div className="mb-4">
                        <h4 className="font-semibold text-gray-700 mb-1">Summary</h4>
                        <p className="text-gray-600 text-sm whitespace-pre-wrap">{opening.summary}</p>
                      </div>
                    )}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                      {opening.open_to && (
                        <div className="col-span-2 md:col-span-4">
                          <span className="text-gray-500">Open to:</span>
                          <p className="font-medium">{opening.open_to}</p>
                        </div>
                      )}
                      {opening.beat && (
                        <div>
                          <span className="text-gray-500">Beat:</span>
                          <p className="font-medium">{opening.beat}</p>
                        </div>
                      )}
                      {opening.found_by && (
                        <div>
                          <span className="text-gray-500">Found by:</span>
                          <p className="font-medium">{opening.found_by}</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        </>
        )}

        {contentType === 'images' && (
        <>
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={scanForImages} disabled={scanning} className="btn-secondary flex items-center gap-2">
            {scanning ? <Loader2 className="animate-spin" size={16} /> : <Eye size={16} />}
            {scanning ? 'Looking… (up to a few minutes)' : 'Look for images now'}
          </button>
          <p className="text-sm text-gray-500">Also runs every night, and whenever you approve an event.</p>
        </div>
        {scanNote && (
          <p className={`text-sm ${scanNote.startsWith('FAILED') ? 'text-red-700' : 'text-gray-700'}`}>{scanNote}</p>
        )}

        {imagesError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-4 flex items-center gap-3">
            <AlertCircle className="text-red-500" size={20} />
            <p className="text-red-700">{imagesError}</p>
          </div>
        )}

        {imagesLoading ? (
          <div className="text-center py-12">
            <Loader2 className="animate-spin mx-auto mb-4" size={48} />
            <p className="text-gray-600">Loading images...</p>
          </div>
        ) : images.length === 0 ? (
          <div className="text-center py-12 card">
            <Calendar size={48} className="mx-auto text-gray-400 mb-4" />
            <p className="text-gray-600 text-lg">No images waiting</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {images.map((img) => (
              <div key={img.id} className="card overflow-hidden">
                <a href={img.stored_url} target="_blank" rel="noopener noreferrer" className="block bg-gray-100">
                  <img src={img.stored_url} alt="" className="w-full aspect-video object-contain" />
                </a>
                <div className="p-4">
                  <h3 className="font-semibold text-gray-900">{img.events?.title || 'Event'}</h3>
                  <p className="text-sm text-gray-600">
                    {[img.events?.organizer, img.events?.date ? formatDate(img.events.date) : null].filter(Boolean).join(' · ')}
                  </p>
                  <p className="text-xs text-gray-500 mt-1">
                    {img.width && img.height ? `${img.width}×${img.height} · ` : ''}from{' '}
                    <a href={img.source_page} target="_blank" rel="noopener noreferrer" className="underline">
                      {(() => { try { return new URL(img.source_page).hostname.replace(/^www\./, ''); } catch { return 'the organiser’s page'; } })()}
                    </a>
                  </p>
                  <div className="flex gap-2 mt-3">
                    <button
                      onClick={() => decideImage(img.id, 'approve')}
                      disabled={imageActionLoading === img.id}
                      className="flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-green-700 bg-green-50 hover:bg-green-100 rounded-lg disabled:opacity-50"
                    >
                      {imageActionLoading === img.id ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
                      Use this image
                    </button>
                    <button
                      onClick={() => decideImage(img.id, 'reject')}
                      disabled={imageActionLoading === img.id}
                      className="flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg disabled:opacity-50"
                    >
                      <X size={16} />
                      Not this event
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        </>
        )}
      </div>
    </Layout>
  );
}
