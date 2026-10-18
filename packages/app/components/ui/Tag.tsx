import { View, type StyleProp, type ViewStyle } from 'react-native';
import { radii, spacing, useTheme } from '../../theme';
import { Text } from './Text';

/** A small non-interactive label. The accent variant means "you're going". */
export function Tag({
  label,
  accent = false,
  style,
}: {
  label: string;
  accent?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          paddingHorizontal: spacing.sm,
          paddingVertical: 3,
          borderRadius: radii.sm,
          backgroundColor: accent ? t.colors.accentSoft : t.colors.bgRaised,
        },
        style,
      ]}
    >
      <Text variant="caption" tone={accent ? 'accent' : 'muted'}>
        {label}
      </Text>
    </View>
  );
}
