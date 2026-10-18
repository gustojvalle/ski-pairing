import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { visibilitySchema, type Visibility } from '@ski/shared';
import {
  Button,
  Choice,
  EmptyState,
  ErrorState,
  Header,
  LoadingList,
  Notice,
  Screen,
  Text,
} from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useDeleteStay, useStays, useUpdateStay } from '../../lib/queries';
import { spacing } from '../../theme';

const visibilityOptions = visibilitySchema.options.map((value) => ({
  value,
  label: value === 'public' ? 'Visible to others' : 'Just for me',
}));

/** The only thing a trip lets you change after the fact is who can see it. */
export default function EditTripScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' ? params.id : undefined;

  const stays = useStays();
  const update = useUpdateStay();
  const remove = useDeleteStay();

  const stay = stays.data?.find((s) => s.id === id);

  return (
    <Screen scroll>
      <Header title="Trip" onBack={() => router.back()} />

      {stays.isPending ? (
        <LoadingList rows={2} />
      ) : stays.isError ? (
        <ErrorState error={stays.error} onRetry={() => void stays.refetch()} />
      ) : !stay ? (
        <EmptyState title="That trip is gone." body="It may have been deleted already." />
      ) : (
        <View style={{ gap: spacing.lg }}>
          <View style={{ gap: spacing.xs }}>
            <Text variant="title">{stay.resort.name}</Text>
            <Text variant="body" tone="muted">
              {formatDate(`${stay.startsOn}T12:00:00Z`)} – {formatDate(`${stay.endsOn}T12:00:00Z`)}
            </Text>
          </View>

          <Choice
            label="Who can see this trip"
            options={visibilityOptions}
            value={stay.visibility}
            onChange={(visibility: Visibility) => update.mutate({ id: stay.id, visibility })}
          />

          {update.isError ? <Notice message={errorMessage(update.error)} tone="danger" /> : null}

          <Button
            label="Delete this trip"
            variant="danger"
            loading={remove.isPending}
            onPress={() => remove.mutate(stay.id, { onSuccess: () => router.back() })}
          />
          {remove.isError ? <Notice message={errorMessage(remove.error)} tone="danger" /> : null}
        </View>
      )}
    </Screen>
  );
}
