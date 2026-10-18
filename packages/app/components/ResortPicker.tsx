import { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Resort } from '@ski/shared';
import { spacing, HIT } from '../theme';
import { useResortSearch } from '../lib/queries';
import { Field } from './ui/Field';
import { Separator } from './ui/Separator';
import { EmptyState, ErrorState, LoadingList } from './ui/States';
import { Text } from './ui/Text';

/**
 * Search-as-you-type resort list. Used by the map feed, the create-event form
 * and the trip form, so the behaviour is identical in all three.
 */
export function ResortPicker({
  label = 'Resort',
  selected,
  onSelect,
  near,
}: {
  label?: string;
  selected?: Resort | null;
  onSelect: (resort: Resort) => void;
  /** Falls back to resorts near this point when the box is empty. */
  near?: { lat: number; lng: number } | null;
}) {
  const [term, setTerm] = useState('');
  const trimmed = term.trim();

  const params =
    trimmed.length >= 2
      ? { query: trimmed, limit: 20 }
      : near
        ? { lat: near.lat, lng: near.lng, limit: 20 }
        : null;

  const query = useResortSearch(params);

  return (
    <View style={{ gap: spacing.md }}>
      <Field
        label={label}
        value={term}
        onChangeText={setTerm}
        autoCapitalize="words"
        placeholder={selected ? selected.name : 'Search resorts'}
        hint={selected ? `Selected: ${selected.name}` : 'Type at least two letters.'}
      />

      {params === null ? null : query.isPending ? (
        <LoadingList rows={2} />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (query.data?.length ?? 0) === 0 ? (
        <EmptyState title="No resorts matched." body="Try a shorter search term." />
      ) : (
        <View>
          {query.data?.map((resort, index) => (
            <View key={resort.id}>
              {index > 0 ? <Separator /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: selected?.id === resort.id }}
                onPress={() => {
                  onSelect(resort);
                  setTerm('');
                }}
                style={({ pressed }) => ({
                  minHeight: HIT,
                  justifyContent: 'center',
                  paddingVertical: spacing.md,
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <Text variant="body">{resort.name}</Text>
                <Text variant="caption" tone="faint">
                  {[resort.region, resort.countryCode].filter(Boolean).join(' · ')}
                </Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
