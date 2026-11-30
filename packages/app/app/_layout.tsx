import { useEffect, useMemo, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '../lib/auth';
import { useMe } from '../lib/queries';
import { useTheme } from '../theme';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

/**
 * Decides which of the three worlds you belong in: signed out, mid-onboarding,
 * or the app. Onboarding is not optional -- the API refuses to let you join
 * anything without a profile and at least one contact handle.
 */
function Gate() {
  const t = useTheme();
  const router = useRouter();
  // Typed as a route tuple; we only care about the group names.
  const segments = useSegments() as string[];
  const { status, session } = useAuth();
  const me = useMe(status === 'signedIn');
  const lastSession = useRef<string | null>(null);

  // A different person signed in: nothing in the cache belongs to them.
  useEffect(() => {
    const id = session?.userId ?? null;
    if (lastSession.current !== null && lastSession.current !== id) {
      queryClient.clear();
    }
    lastSession.current = id;
  }, [session?.userId]);

  const group = segments[0];
  const inAuth = group === '(auth)';
  const inOnboarding = group === '(onboarding)';

  const target = useMemo(() => {
    if (status === 'loading') return null;
    // Handles its own signed-in/out states; a recovery session must not be
    // swept off to onboarding or the map before the new password is set.
    if (group === 'reset-password') return null;
    if (status === 'signedOut') return inAuth ? null : '/(auth)/sign-in';

    // Signed in: wait for the profile before deciding anything.
    if (me.isPending || me.isError) return null;

    const profile = me.data;
    if (!profile) return inOnboarding ? null : '/(onboarding)/profile';
    if (profile.socials.length === 0) {
      return segments[1] === 'contacts' ? null : '/(onboarding)/contacts';
    }
    if (inAuth || inOnboarding || segments.length === 0) return '/(tabs)/map';
    return null;
  }, [status, group, inAuth, inOnboarding, me.isPending, me.isError, me.data, segments]);

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  const settling =
    status === 'loading' || (status === 'signedIn' && me.isPending && segments.length === 0);

  return (
    <>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      {settling ? (
        <View style={{ flex: 1, backgroundColor: t.colors.bg, justifyContent: 'center' }}>
          <ActivityIndicator color={t.colors.fgFaint} />
        </View>
      ) : (
        <Stack screenOptions={{ headerShown: false, animation: 'fade' }} />
      )}
    </>
  );
}
