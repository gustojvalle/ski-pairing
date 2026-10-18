import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { ProfileForm } from '../../components/forms/ProfileForm';
import { Header, Screen, Text } from '../../components/ui';
import { useMe } from '../../lib/queries';
import { spacing } from '../../theme';

export default function OnboardingProfile() {
  const router = useRouter();
  const me = useMe();

  return (
    <Screen scroll>
      <Header
        title="Who are you on the hill?"
        subtitle="Two minutes, and then you can see what is happening around you."
      />
      <View style={{ gap: spacing.lg }}>
        <Text variant="caption" tone="faint">
          Step 1 of 2
        </Text>
        <ProfileForm
          initial={me.data ?? null}
          submitLabel="Continue"
          onDone={() => router.replace('/(onboarding)/contacts')}
        />
      </View>
    </Screen>
  );
}
