import { useRouter } from 'expo-router';
import { ProfileForm } from '../../components/forms/ProfileForm';
import { ErrorState, Header, LoadingList, Screen } from '../../components/ui';
import { useMe } from '../../lib/queries';

export default function EditProfileScreen() {
  const router = useRouter();
  const me = useMe();

  return (
    <Screen scroll>
      <Header title="Your profile" onBack={() => router.back()} />
      {me.isPending ? (
        <LoadingList rows={3} />
      ) : me.isError ? (
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      ) : (
        <ProfileForm initial={me.data ?? null} submitLabel="Save" onDone={() => router.back()} />
      )}
    </Screen>
  );
}
