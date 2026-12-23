// OAuth `state` for the connect flows (api/auth/connect.ts, api/auth/meta/connect.ts) and
// their callbacks. Each connect issues a random, single-use state that expires after ten
// minutes; the callback refuses any state it did not issue, so a callback URL carrying
// someone else's authorisation code cannot overwrite our platform tokens.
//
// Held in memory, not a cookie: the connect routes are called with a session bearer (not a
// browser navigation) and the callbacks' redirect URIs may sit on a different host from the
// page, so a cookie would not reliably come back. One container serves this app; a restart
// or redeploy between connect and callback drops the state, and the connect is retried.
import crypto from 'crypto';

const TTL_MS = 10 * 60 * 1000;
const pending = new Map<string, { flow: string; expires: number }>();

export function issueState(flow: string): string {
  const now = Date.now();
  for (const [key, entry] of pending) if (entry.expires < now) pending.delete(key);
  const state = crypto.randomBytes(16).toString('hex');
  pending.set(state, { flow, expires: now + TTL_MS });
  return state;
}

/** True only for a state this server issued for this flow, unexpired, and not used before. */
export function consumeState(flow: string, state: unknown): boolean {
  if (typeof state !== 'string') return false;
  const entry = pending.get(state);
  if (!entry) return false;
  pending.delete(state);
  return entry.flow === flow && entry.expires >= Date.now();
}
