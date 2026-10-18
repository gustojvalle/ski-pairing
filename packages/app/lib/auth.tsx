import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, setAccessToken, setUnauthorizedHandler } from './api';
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

interface AuthValue {
  session: Session | null;
  status: AuthStatus;
  devAuthEnabled: boolean;
  supabaseConfigured: boolean;
  signInDev: (email: string) => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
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

  // A 401 from the API means the token is dead; drop it rather than looping.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      void signOut();
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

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
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error('No Supabase project is configured. Use the development sign-in instead.');
    }
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(error.message);
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const supabase = getSupabase();
    if (!supabase) {
      throw new Error('No Supabase project is configured. Use the development sign-in instead.');
    }
    const { error } = await supabase.auth.signUp({ email: email.trim(), password });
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
      signOut,
    }),
    [session, status, signInDev, signIn, signUp, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}
