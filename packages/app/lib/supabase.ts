import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { storage } from './storage';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';

export const devAuthEnabled = process.env.EXPO_PUBLIC_DEV_AUTH === 'true';
export const supabaseConfigured = url.length > 0 && anonKey.length > 0;

let client: SupabaseClient | null = null;

/**
 * Lazily built so the app still boots (in dev-auth mode) without a Supabase
 * project. Returns null when no project is configured.
 */
export function getSupabase(): SupabaseClient | null {
  if (!supabaseConfigured) return null;
  client ??= createClient(url, anonKey, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      // We are not an OAuth redirect target; never parse the URL fragment.
      detectSessionInUrl: false,
    },
  });
  return client;
}
