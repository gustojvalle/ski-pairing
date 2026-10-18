import { useRouter } from 'expo-router';
import { ContactsForm } from '../../components/forms/ContactsForm';
import { ErrorState, Header, LoadingList, Notice, Screen } from '../../components/ui';
import { useSocials } from '../../lib/queries';

export default function EditContactsScreen() {
  const router = useRouter();
  const socials = useSocials();

  return (
    <Screen scroll>
      <Header
        title="Your contacts"
        subtitle="Only people you're actually meeting see these, and only on the day."
        onBack={() => router.back()}
      />
      <Notice
        message={
          'Saving replaces the whole set. Anyone who already has your handle from a past ' +
          'meet-up keeps it — this only changes what we hand out from now on.'
        }
      />
      {socials.isPending ? (
        <LoadingList rows={2} />
      ) : socials.isError ? (
        <ErrorState error={socials.error} onRetry={() => void socials.refetch()} />
      ) : (
        <ContactsForm initial={socials.data ?? []} submitLabel="Save" onDone={() => router.back()} />
      )}
    </Screen>
  );
}
