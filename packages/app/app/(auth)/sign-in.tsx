import { useState } from 'react';
import { View } from 'react-native';
import { API_URL, errorMessage } from '../../lib/api';
import { useAuth, type OAuthProvider } from '../../lib/auth';
import { spacing } from '../../theme';
import { Button, Field, Notice, Screen, Separator, Text } from '../../components/ui';

type Mode = 'signIn' | 'signUp' | 'reset';
type Busy = 'password' | 'dev' | OAuthProvider | null;

export default function SignInScreen() {
  const {
    devAuthEnabled,
    supabaseConfigured,
    signIn,
    signUp,
    signInDev,
    signInWithProvider,
    requestPasswordReset,
  } = useAuth();

  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const run = async (kind: Exclude<Busy, null>, action: () => Promise<void>) => {
    setBusy(kind);
    setError(null);
    setInfo(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const switchTo = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
  };

  const submitPassword = () =>
    run('password', async () => {
      if (mode === 'signIn') return signIn(email, password);
      if (mode === 'reset') {
        await requestPasswordReset(email);
        // Same copy whether or not the address has an account.
        setInfo(`If ${email.trim()} has an account, a reset link is on its way.`);
        return;
      }
      const { needsConfirmation } = await signUp(email, password);
      if (needsConfirmation) {
        setInfo(`Check ${email.trim()} for a link to confirm your account.`);
        setPassword('');
      }
    });

  const passwordOk = mode === 'reset' || password.length >= 8;
  const primaryLabel =
    mode === 'signIn' ? 'Sign in' : mode === 'signUp' ? 'Create account' : 'Send reset link';

  return (
    <Screen scroll>
      <View style={{ paddingTop: spacing.xxxl, gap: spacing.sm }}>
        <Text variant="display">Find people to ride with.</Text>
        <Text variant="body" tone="muted">
          Meet-ups at the resort you are actually at, with people at roughly your level.
        </Text>
      </View>

      {supabaseConfigured && mode !== 'reset' ? (
        <View style={{ gap: spacing.sm, marginTop: spacing.xl }}>
          <Button
            label="Continue with Apple"
            variant="secondary"
            loading={busy === 'apple'}
            disabled={busy !== null}
            onPress={() => void run('apple', () => signInWithProvider('apple'))}
          />
          <Button
            label="Continue with Google"
            variant="secondary"
            loading={busy === 'google'}
            disabled={busy !== null}
            onPress={() => void run('google', () => signInWithProvider('google'))}
          />
          <Separator />
        </View>
      ) : null}

      <View style={{ gap: spacing.md, marginTop: supabaseConfigured && mode !== 'reset' ? spacing.md : spacing.xl }}>
        {mode === 'reset' ? (
          <Text variant="subtitle">Reset your password</Text>
        ) : null}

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
            {mode !== 'reset' ? (
              <Field
                label="Password"
                value={password}
                onChangeText={setPassword}
                placeholder="At least 8 characters"
                autoCapitalize="none"
                autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
                secureTextEntry
              />
            ) : null}
            <Button
              label={primaryLabel}
              loading={busy === 'password'}
              disabled={!emailLooksValid || !passwordOk || busy !== null}
              onPress={() => void submitPassword()}
            />
            {mode === 'signIn' ? (
              <Button label="Forgot password" variant="quiet" onPress={() => switchTo('reset')} />
            ) : null}
            <Button
              label={mode === 'signUp' ? 'I already have an account' : mode === 'reset' ? 'Back to sign in' : 'I need an account'}
              variant="quiet"
              onPress={() => switchTo(mode === 'signIn' ? 'signUp' : 'signIn')}
            />
          </>
        ) : null}
      </View>

      {info ? <Notice message={info} tone="accent" /> : null}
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
