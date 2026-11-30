import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { api, setAccessToken, setTokenRefresher, setUnauthorizedHandler } from './api';
import { storage } from './storage';
import { devAuthEnabled, getSupabase, supabaseConfigured } from './supabase';

const DEV_SESSION_KEY = 'ski.devSession';

export interface Session {
  accessToken: string;
  userId: string;
  email: string | null;
  /** True when the token came from POST /v1/auth/dev-token. */
  dev: boolean;
}

export type AuthStatus = 'loading' | 'signedIn' | 'signedOut';

export type OAuthProvider = 'google' | 'apple';

export interface SignUpResult {
  /** True when the project requires email confirmation before a session exists. */
  needsConfirmation: boolean;
}

/**
 * Where Supabase sends people back to. Both must be in the project's
 * Authentication → URL Configuration → Redirect URLs allow-list.
 * Web: https://<origin>/callback. Native: skipairing://callback.
 */
export function redirectUrl(path: 'callback' | 'reset-password'): string {
  if (Platform.OS === 'web') return `${globalThis.location.origin}/${path}`;
  return Linking.createURL(path);
}

const exchanges = new Map<string, Promise<void>>();

async function doExchange(code: string): Promise<void> {
  const { error } = await requireSupabase().auth.exchangeCodeForSession(code);
  if (error) {
    // The verifier lives on the device that started the flow.
    throw new Error(
      /verifier/i.test(error.message)
        ? 'Open the link on the same device and browser you requested it from.'
        : error.message,
    );
  }
}

function requireSupabase() {
  const supabase = getSupabase();
  if (!supabase) {
    throw new Error('No Supabase project is configured. Use the development sign-in instead.');
  }
  return supabase;
}

interface AuthValue {
  session: Session | null;
  status: AuthStatus;
  devAuthEnabled: boolean;
  supabaseConfigured: boolean;
  signInDev: (email: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<SignUpResult>;
  signInWithProvider: (provider: OAuthProvider) => Promise<void>;
  /** Completes a PKCE redirect (OAuth, email confirmation, password reset). */
  exchangeCode: (code: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  updatePassword: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSessionState] = useState<Session | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const mounted = useRef(true);

  // Keep the API client's bearer token in lockstep with the session.
  const setSession = useCallback((next: Session | null) => {
    setAccessToken(next?.accessToken ?? null);
    setSessionState(next);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Restore whatever we stored last time.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (devAuthEnabled) {
        const raw = await storage.getItem(DEV_SESSION_KEY);
        if (cancelled) return;
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as Partial<Session>;
            if (typeof parsed.accessToken === 'string' && typeof parsed.userId === 'string') {
              setSession({
                accessToken: parsed.accessToken,
                userId: parsed.userId,
                email: typeof parsed.email === 'string' ? parsed.email : null,
                dev: true,
              });
              setStatus('signedIn');
              return;
            }
          } catch {
            await storage.removeItem(DEV_SESSION_KEY);
          }
        }
        setStatus('signedOut');
        return;
      }

      const supabase = getSupabase();
      if (!supabase) {
        setStatus('signedOut');
        return;
      }
      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      const s = data.session;
      if (s) {
        setSession({
          accessToken: s.access_token,
          userId: s.user.id,
          email: s.user.email ?? null,
          dev: false,
        });
        setStatus('signedIn');
      } else {
        setStatus('signedOut');
      }
    })().catch(() => {
      if (!cancelled) setStatus('signedOut');
    });

    return () => {
      cancelled = true;
    };
  }, [setSession]);

  // Follow Supabase token refreshes.
  useEffect(() => {
    if (devAuthEnabled) return;
    const supabase = getSupabase();
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      if (!mounted.current) return;
      if (s) {
        setSession({
          accessToken: s.access_token,
          userId: s.user.id,
          email: s.user.email ?? null,
          dev: false,
        });
        setStatus('signedIn');
      } else {
        setSession(null);
        setStatus('signedOut');
      }
    });
    return () => data.subscription.unsubscribe();
  }, [setSession]);

  const signOut = useCallback(async () => {
    await storage.removeItem(DEV_SESSION_KEY);
    if (!devAuthEnabled) {
      await getSupabase()?.auth.signOut();
    }
    setSession(null);
    setStatus('signedOut');
  }, [setSession]);

  // A 401 that survived one refresh (see lib/api.ts) means the session is
  // dead; drop it rather than looping.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void signOut();
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  useEffect(() => {
    if (devAuthEnabled) return;
    const supabase = getSupabase();
    if (!supabase) return;
    setTokenRefresher(async () => {
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session) return null;
      // onAuthStateChange also fires, but the retry must not race it.
      setAccessToken(data.session.access_token);
      return data.session.access_token;
    });
    return () => setTokenRefresher(null);
  }, []);

  const signInDev = useCallback(
    async (email: string) => {
      const result = await api.devToken(email.trim());
      const next: Session = {
        accessToken: result.accessToken,
        userId: result.userId,
        email: email.trim(),
        dev: true,
      };
      await storage.setItem(DEV_SESSION_KEY, JSON.stringify(next));
      setSession(next);
      setStatus('signedIn');
    },
    [setSession],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await requireSupabase().auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error) throw new Error(error.message);
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const { data, error } = await requireSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: { emailRedirectTo: redirectUrl('callback') },
    });
    if (error) throw new Error(error.message);
    // With confirmation on, Supabase returns a user but no session (and, to
    // avoid revealing who has an account, does the same for existing emails).
    return { needsConfirmation: data.session === null };
  }, []);

  const exchangeCode = useCallback((code: string) => {
    // A code is single-use, and it can reach us twice: React StrictMode runs
    // effects twice, and on Android the redirect both resolves the auth
    // session and deep-links into /callback. Share the first attempt.
    let pending = exchanges.get(code);
    if (!pending) {
      pending = doExchange(code);
      exchanges.set(code, pending);
    }
    return pending;
  }, []);

  const signInWithProvider = useCallback(
    async (provider: OAuthProvider) => {
      const supabase = requireSupabase();
      const redirectTo = redirectUrl('callback');

      if (Platform.OS === 'web') {
        // Full-page redirect; app/(auth)/callback.tsx finishes the job.
        const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
        if (error) throw new Error(error.message);
        return;
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (error) throw new Error(error.message);

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type !== 'success') return; // cancelled or dismissed

      const { queryParams } = Linking.parse(result.url);
      const description = queryParams?.error_description ?? queryParams?.error;
      if (typeof description === 'string') throw new Error(description);
      const code = queryParams?.code;
      if (typeof code !== 'string') throw new Error('Sign-in did not complete.');
      await exchangeCode(code);
    },
    [exchangeCode],
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await requireSupabase().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: redirectUrl('reset-password'),
    });
    if (error) throw new Error(error.message);
  }, []);

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await requireSupabase().auth.updateUser({ password });
    if (error) throw new Error(error.message);
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      session,
      status,
      devAuthEnabled,
      supabaseConfigured,
      signInDev,
      signIn,
      signUp,
      signInWithProvider,
      exchangeCode,
      requestPasswordReset,
      updatePassword,
      signOut,
    }),
    [
      session,
      status,
      signInDev,
      signIn,
      signUp,
      signInWithProvider,
      exchangeCode,
      requestPasswordReset,
      updatePassword,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
