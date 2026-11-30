import { AppState, Platform } from 'react-native';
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
  if (client) return client;

  client = createClient(url, anonKey, {
    auth: {
      storage,
      persistSession: true,
      autoRefreshToken: true,
      // PKCE: redirects carry a one-time `?code=` that is useless without the
      // verifier kept in this device's storage, never a token in the URL.
      flowType: 'pkce',
      // We exchange the code ourselves in app/(auth)/callback.tsx and
      // app/reset-password.tsx, so there is exactly one place that does it.
      detectSessionInUrl: false,
    },
  });

  // On web supabase-js pauses refresh on tab visibility itself. On native the
  // timer keeps no promises in the background, so tie it to AppState.
  if (Platform.OS !== 'web') {
    const c = client;
    if (AppState.currentState === 'active') void c.auth.startAutoRefresh();
    AppState.addEventListener('change', (state) => {
      if (state === 'active') void c.auth.startAutoRefresh();
      else void c.auth.stopAutoRefresh();
    });
  }

  return client;
}
