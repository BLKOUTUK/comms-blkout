
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

// Helper to check if Supabase is configured
export const isSupabaseConfigured = (): boolean => {
  return Boolean(supabaseUrl && supabaseAnonKey && supabaseUrl !== '' && supabaseAnonKey !== '');
};

// Create Supabase client only if credentials are provided.
// If not configured there is no database to talk to. This used to build a client against
// https://placeholder.supabase.co, so a misconfigured build looked healthy and failed quietly;
// now any use of the client throws a named error. Callers that check isSupabaseConfigured()
// first are unaffected.
const NOT_CONFIGURED = 'Supabase is not configured: VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY were missing at build time';
if (!isSupabaseConfigured()) console.error(NOT_CONFIGURED);

export const supabase: SupabaseClient = isSupabaseConfigured()
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    })
  : (new Proxy({}, {
      get() {
        throw new Error(NOT_CONFIGURED);
      },
    }) as SupabaseClient);

// Helper function to handle Supabase errors
export const handleSupabaseError = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }
  return 'An unknown error occurred';
};
