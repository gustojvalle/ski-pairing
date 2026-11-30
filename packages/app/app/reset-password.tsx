import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { spacing, useTheme } from '../theme';
import { Button, Field, Notice, Screen, Text } from '../components/ui';

/**
 * Target of the password-reset email. The link carries a PKCE code; trading
 * it in yields a short-lived recovery session, which is what lets
 * updateUser() set the new password. Lives outside (auth) so the gate does
 * not bounce you to the map the moment that session appears.
 */
export default function ResetPasswordScreen() {
  const t = useTheme();
  const router = useRouter();
  const { status, exchangeCode, updatePassword } = useAuth();
  const params = useLocalSearchParams<{ code?: string; error_description?: string }>();
  const code = typeof params.code === 'string' ? params.code : null;

  const [phase, setPhase] = useState<'exchanging' | 'ready' | 'failed'>(code ? 'exchanging' : 'ready');
  const [error, setError] = useState<string | null>(
    typeof params.error_description === 'string' ? params.error_description : null,
  );
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!code || params.error_description) return;
    exchangeCode(code)
      .then(() => setPhase('ready'))
      .catch((e: unknown) => {
        setError(errorMessage(e));
        setPhase('failed');
      });
  }, [code, params.error_description, exchangeCode]);

  if (phase === 'exchanging' || status === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: t.colors.bg, justifyContent: 'center' }}>
        <ActivityIndicator color={t.colors.fgFaint} />
      </View>
    );
  }

  if (phase === 'failed' || params.error_description || status !== 'signedIn') {
    return (
      <Screen>
        <View style={{ gap: spacing.md, paddingTop: spacing.xxxl }}>
          <Notice message={error ?? 'This reset link is invalid or has expired.'} tone="danger" />
          <Button label="Back to sign in" variant="secondary" onPress={() => router.replace('/(auth)/sign-in')} />
        </View>
      </Screen>
    );
  }

  const mismatch = confirm.length > 0 && confirm !== password;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await updatePassword(password);
      router.replace('/');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen scroll>
      <View style={{ gap: spacing.md, paddingTop: spacing.xxxl }}>
        <Text variant="title">Choose a new password</Text>
        <Field
          label="New password"
          value={password}
          onChangeText={setPassword}
          placeholder="At least 8 characters"
          autoCapitalize="none"
          autoComplete="new-password"
          secureTextEntry
        />
        <Field
          label="Repeat it"
          value={confirm}
          onChangeText={setConfirm}
          autoCapitalize="none"
          autoComplete="new-password"
          secureTextEntry
          error={mismatch ? 'Passwords do not match.' : undefined}
        />
        <Button
          label="Save password"
          loading={busy}
          disabled={password.length < 8 || confirm !== password || busy}
          onPress={() => void submit()}
        />
        {error ? <Notice message={error} tone="danger" /> : null}
      </View>
    </Screen>
  );
}
