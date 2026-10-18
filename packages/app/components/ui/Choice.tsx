import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { HIT, radii, spacing, useTheme } from '../../theme';
import { Text } from './Text';

export interface Option<T extends string> {
  value: T;
  label: string;
}

/**
 * A row of mutually exclusive options. Wraps rather than scrolls, so long
 * label sets (skill levels) stay reachable on a narrow screen.
 */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  hint,
  style,
}: {
  label?: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (next: T) => void;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    <View style={[{ gap: spacing.sm }, style]}>
      {label ? (
        <Text variant="label" tone="muted">
          {label}
        </Text>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              style={({ pressed }) => ({
                minHeight: HIT,
                justifyContent: 'center',
                paddingHorizontal: spacing.lg,
                borderRadius: radii.pill,
                borderWidth: 1,
                borderColor: selected ? t.colors.accent : t.colors.line,
                backgroundColor: selected ? t.colors.accentSoft : 'transparent',
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text variant="label" tone={selected ? 'accent' : 'muted'}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {hint ? (
        <Text variant="caption" tone="faint">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
