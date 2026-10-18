import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { ContactsForm } from '../../components/forms/ContactsForm';
import { Header, Notice, Screen, Text } from '../../components/ui';
import { useSocials } from '../../lib/queries';
import { spacing } from '../../theme';

export default function OnboardingContacts() {
  const router = useRouter();
  const socials = useSocials();

  return (
    <Screen scroll>
      <Header
        title="How should people reach you?"
        subtitle="Only people you're actually meeting see these, and only on the day."
      />
      <View style={{ gap: spacing.lg }}>
        <Text variant="caption" tone="faint">
          Step 2 of 2
        </Text>

        <Notice
          message={
            'Your handles stay hidden until you have joined the same meet-up as someone, and ' +
            'even then only from the morning of the event until a day after it ends. Nobody ' +
            'browsing the app can see them.'
          }
        />

        <ContactsForm
          initial={socials.data ?? []}
          submitLabel="Finish"
          onDone={() => router.replace('/(tabs)/map')}
        />
      </View>
    </Screen>
  );
}
