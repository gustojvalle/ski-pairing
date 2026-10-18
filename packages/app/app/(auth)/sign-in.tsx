import { useState } from 'react';
import { View } from 'react-native';
import { API_URL, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { spacing } from '../../theme';
import { Button, Field, Notice, Screen, Separator, Text } from '../../components/ui';

type Mode = 'signIn' | 'signUp';

export default function SignInScreen() {
  const { devAuthEnabled, supabaseConfigured, signIn, signUp, signInDev } = useAuth();

  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'password' | 'dev' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const run = async (kind: 'password' | 'dev', action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen scroll>
      <View style={{ paddingTop: spacing.xxxl, gap: spacing.sm }}>
        <Text variant="display">Find people to ride with.</Text>
        <Text variant="body" tone="muted">
          Meet-ups at the resort you are actually at, with people at roughly your level.
        </Text>
      </View>

      <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
        <Field
          label="Email"
          value={email}
          onChangeText={setEmail}
          placeholder="you@example.com"
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
        />

        {supabaseConfigured ? (
          <>
            <Field
              label="Password"
              value={password}
              onChangeText={setPassword}
              placeholder="At least 8 characters"
              autoCapitalize="none"
              autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
              secureTextEntry
            />
            <Button
              label={mode === 'signIn' ? 'Sign in' : 'Create account'}
              loading={busy === 'password'}
              disabled={!emailLooksValid || password.length < 8 || busy !== null}
              onPress={() =>
                void run('password', () =>
                  mode === 'signIn' ? signIn(email, password) : signUp(email, password),
                )
              }
            />
            <Button
              label={mode === 'signIn' ? 'I need an account' : 'I already have an account'}
              variant="quiet"
              onPress={() => {
                setMode(mode === 'signIn' ? 'signUp' : 'signIn');
                setError(null);
              }}
            />
          </>
        ) : null}
      </View>

      {error ? <Notice message={error} tone="danger" /> : null}

      {devAuthEnabled ? (
        <View style={{ gap: spacing.md, marginTop: supabaseConfigured ? spacing.lg : 0 }}>
          {supabaseConfigured ? <Separator /> : null}
          <Text variant="label" tone="muted">
            Development
          </Text>
          <Text variant="caption" tone="faint">
            Mints a token from {API_URL}/v1/auth/dev-token. No Supabase project needed. This route
            is disabled in production.
          </Text>
          <Button
            label="Continue with a development token"
            variant={supabaseConfigured ? 'secondary' : 'primary'}
            loading={busy === 'dev'}
            disabled={!emailLooksValid || busy !== null}
            onPress={() => void run('dev', () => signInDev(email))}
          />
        </View>
      ) : null}

      {!devAuthEnabled && !supabaseConfigured ? (
        <Notice
          message={
            'No sign-in method is configured. Set EXPO_PUBLIC_SUPABASE_URL and ' +
            'EXPO_PUBLIC_SUPABASE_ANON_KEY, or set EXPO_PUBLIC_DEV_AUTH=true to use the ' +
            'development token route.'
          }
        />
      ) : null}
    </Screen>
  );
}
