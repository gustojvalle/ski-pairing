import { useEffect, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import { useRouter } from 'expo-router';
import type { EventCard } from '@ski/shared';
import { EventRow } from '../../components/EventRow';
import {
  Button,
  Choice,
  EmptyState,
  ErrorState,
  Header,
  LoadingList,
  Screen,
  Separator,
} from '../../components/ui';
import { pushLocation } from '../../lib/location';
import { useEventSearch, useMyEvents } from '../../lib/queries';
import { spacing } from '../../theme';

const FALLBACK_CENTER = { lat: 45.9237, lng: 6.8694 };

type Scope = 'nearby' | 'hosting' | 'joined';
type When = 'upcoming' | 'past';

const scopeOptions = [
  { value: 'nearby' as const, label: 'Nearby' },
  { value: 'hosting' as const, label: 'Hosting' },
  { value: 'joined' as const, label: 'Joined' },
];

const whenOptions = [
  { value: 'upcoming' as const, label: 'Upcoming' },
  { value: 'past' as const, label: 'Past' },
];

export default function EventsScreen() {
  const router = useRouter();
  const [scope, setScope] = useState<Scope>('nearby');
  const [when, setWhen] = useState<When>('upcoming');
  const [here, setHere] = useState(FALLBACK_CENTER);

  useEffect(() => {
    let cancelled = false;
    void pushLocation({ ask: false }).then((fix) => {
      if (!cancelled && fix) setHere({ lat: fix.lat, lng: fix.lng });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const nearby = useEventSearch(
    scope === 'nearby' ? { lat: here.lat, lng: here.lng, radiusM: 60_000, limit: 100 } : null,
  );
  const mine = useMyEvents({
    role: scope === 'nearby' ? undefined : scope,
    when,
    enabled: scope !== 'nearby',
  });

  const active = scope === 'nearby' ? nearby : mine;
  const data: EventCard[] = active.data ?? [];

  const empty = useMemo(() => {
    if (scope === 'nearby') {
      return {
        title: 'Nothing within an hour of here.',
        body: 'Search a resort on the map, or host the first meet-up yourself.',
      };
    }
    if (scope === 'hosting') {
      return when === 'upcoming'
        ? { title: 'You are not hosting anything yet.', body: 'Someone has to go first.' }
        : { title: 'No meet-ups you hosted have finished yet.' };
    }
    return when === 'upcoming'
      ? { title: 'You have not joined anything yet.', body: 'Meet-ups near you are on the map.' }
      : { title: 'Nothing in your history yet.' };
  }, [scope, when]);

  return (
    <Screen edges={['top']}>
      <Header
        title="Meet-ups"
        right={
          <Button label="Host" variant="secondary" block={false} onPress={() => router.push('/events/new')} />
        }
      />

      <View style={{ gap: spacing.md, paddingBottom: spacing.md }}>
        <Choice options={scopeOptions} value={scope} onChange={setScope} />
        {scope === 'nearby' ? null : (
          <Choice options={whenOptions} value={when} onChange={setWhen} />
        )}
      </View>

      <Separator />

      {active.isPending ? (
        <View style={{ paddingTop: spacing.lg }}>
          <LoadingList rows={4} />
        </View>
      ) : active.isError ? (
        <ErrorState error={active.error} onRetry={() => void active.refetch()} />
      ) : data.length === 0 ? (
        <EmptyState
          title={empty.title}
          body={empty.body}
          actionLabel={scope === 'nearby' ? 'Open the map' : undefined}
          onAction={scope === 'nearby' ? () => router.push('/(tabs)/map') : undefined}
        />
      ) : (
        <FlatList
          data={data}
          keyExtractor={(item) => item.id}
          ItemSeparatorComponent={Separator}
          contentContainerStyle={{ paddingBottom: spacing.xxl }}
          refreshing={active.isFetching}
          onRefresh={() => void active.refetch()}
          renderItem={({ item }) => (
            <EventRow event={item} onPress={() => router.push(`/events/${item.id}`)} />
          )}
        />
      )}
    </Screen>
  );
}
