import { View } from 'react-native';
import { spacing, useTheme } from '../../theme';
import { Text } from '../ui/Text';
import type { EventsMapProps } from './types';

/**
 * Platform fallback. Metro resolves `EventsMap.web.tsx` on web and
 * `EventsMap.native.tsx` on iOS/Android, so this only renders on a platform
 * that has neither -- and it is what TypeScript type-checks callers against.
 */
export default function EventsMap({ events }: EventsMapProps) {
  const t = useTheme();
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: t.colors.bgRaised,
        alignItems: 'center',
        justifyContent: 'center',
        padding: spacing.lg,
      }}
    >
      <Text variant="body" tone="muted">
        {events.length} meet-ups nearby. Maps are not available on this platform.
      </Text>
    </View>
  );
}

export type { EventsMapProps };
