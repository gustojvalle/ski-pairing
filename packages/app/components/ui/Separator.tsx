import { View, type StyleProp, type ViewStyle } from 'react-native';
import { hairline, useTheme } from '../../theme';

/** A hairline. Used instead of cards-with-shadows almost everywhere. */
export function Separator({
  inset = 0,
  style,
}: {
  inset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    <View
      style={[
        { height: hairline, backgroundColor: t.colors.line, marginLeft: inset },
        style,
      ]}
    />
  );
}
