import { Pressable, View } from 'react-native';
import { DISCIPLINE_LABEL, type EventCard } from '@ski/shared';
import { spacing, useTheme } from '../theme';
import { formatDistance, formatSkillRange, formatSpots, formatWindow } from '../lib/format';
import { Tag } from './ui/Tag';
import { Text } from './ui/Text';

/** One meet-up in a list. Hairline-separated, no card, no shadow. */
export function EventRow({ event, onPress }: { event: EventCard; onPress: () => void }) {
  const t = useTheme();
  const distance = formatDistance(event.distanceM);
  const cancelled = event.status === 'cancelled';

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${event.title} at ${event.resort.name}`}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingVertical: spacing.lg,
        gap: spacing.sm,
        opacity: pressed ? 0.6 : cancelled ? 0.55 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.md }}>
        <Text variant="subtitle" style={{ flex: 1 }} numberOfLines={2}>
          {event.title}
        </Text>
        <Text variant="caption" tone={event.spotsLeft > 0 ? 'muted' : 'faint'}>
          {cancelled ? 'Cancelled' : formatSpots(event)}
        </Text>
      </View>

      <Text variant="body" tone="muted">
        {event.resort.name} · {formatWindow(event.startsAt, event.endsAt)}
      </Text>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center' }}>
        {event.viewerIsMember ? <Tag label="You're going" accent /> : null}
        <Tag label={DISCIPLINE_LABEL[event.discipline]} />
        <Tag label={formatSkillRange(event.skillMin, event.skillMax)} />
        {distance ? (
          <Text variant="caption" tone="faint" style={{ color: t.colors.fgFaint }}>
            {distance}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
