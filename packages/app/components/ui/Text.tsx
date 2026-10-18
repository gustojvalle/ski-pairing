import { Text as RNText, type StyleProp, type TextProps, type TextStyle } from 'react-native';
import { useTheme, type Theme } from '../../theme';

export type TextVariant = keyof Theme['type'];
export type TextTone = 'default' | 'muted' | 'faint' | 'accent' | 'danger' | 'onAccent';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  tone?: TextTone;
  style?: StyleProp<TextStyle>;
}

export function Text({ variant = 'body', tone = 'default', style, ...rest }: AppTextProps) {
  const t = useTheme();
  const colour = {
    default: t.colors.fg,
    muted: t.colors.fgMuted,
    faint: t.colors.fgFaint,
    accent: t.colors.accent,
    danger: t.colors.danger,
    onAccent: t.colors.onAccent,
  }[tone];

  return <RNText {...rest} style={[t.type[variant], { color: colour }, style]} />;
}
