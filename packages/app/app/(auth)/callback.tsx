import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { spacing, useTheme } from '../../theme';
import { Button, Notice, Screen } from '../../components/ui';

/**
 * Landing page for PKCE redirects: OAuth (Google, Apple) and the sign-up
 * confirmation email. Once the code is exchanged the session changes and the
 * gate in app/_layout.tsx moves you on; this screen only handles failure.
 */
export default function CallbackScreen() {
  const t = useTheme();
  const router = useRouter();
  const { exchangeCode } = useAuth();
  const params = useLocalSearchParams<{ code?: string; error_description?: string; error?: string }>();
  const [error, setError] = useState<string | null>(null);

  const code = typeof params.code === 'string' ? params.code : null;
  const providerError = params.error_description ?? params.error;

  useEffect(() => {
    if (providerError) {
      setError(String(providerError));
      return;
    }
    if (!code) {
      setError('This sign-in link is incomplete or has already been used.');
      return;
    }
    exchangeCode(code).catch((e: unknown) => setError(errorMessage(e)));
  }, [code, providerError, exchangeCode]);

  if (!error) {
    return (
      <View style={{ flex: 1, backgroundColor: t.colors.bg, justifyContent: 'center' }}>
        <ActivityIndicator color={t.colors.fgFaint} />
      </View>
    );
  }

  return (
    <Screen>
      <View style={{ gap: spacing.md, paddingTop: spacing.xxxl }}>
        <Notice message={error} tone="danger" />
        <Button label="Back to sign in" variant="secondary" onPress={() => router.replace('/(auth)/sign-in')} />
      </View>
    </Screen>
  );
}
