import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { HIT, spacing } from '../../theme';
import { Text } from './Text';

/** Screen title block. Generous whitespace, no chrome. */
export function Header({
  title,
  subtitle,
  right,
  onBack,
  backLabel = 'Back',
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
}) {
  return (
    <View style={{ paddingTop: spacing.lg, paddingBottom: spacing.md, gap: spacing.xs }}>
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={backLabel}
          onPress={onBack}
          style={({ pressed }) => ({
            minHeight: HIT,
            justifyContent: 'center',
            alignSelf: 'flex-start',
            paddingRight: spacing.lg,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text variant="label" tone="muted">
            ← {backLabel}
          </Text>
        </Pressable>
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
        <View style={{ flex: 1, gap: spacing.xs }}>
          <Text variant="display">{title}</Text>
          {subtitle ? (
            <Text variant="body" tone="muted">
              {subtitle}
            </Text>
          ) : null}
        </View>
        {right}
      </View>
    </View>
  );
}
