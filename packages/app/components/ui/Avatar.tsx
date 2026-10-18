import { Image, View } from 'react-native';
import { useTheme } from '../../theme';
import { Text } from './Text';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + second).toUpperCase();
}

export function Avatar({
  name,
  uri,
  size = 40,
}: {
  name: string;
  uri?: string | null;
  size?: number;
}) {
  const t = useTheme();
  const common = {
    width: size,
    height: size,
    borderRadius: size / 2,
    backgroundColor: t.colors.bgRaised,
  };

  if (uri) {
    return <Image source={{ uri }} style={common} accessibilityLabel={name} accessible />;
  }

  return (
    <View style={[common, { alignItems: 'center', justifyContent: 'center' }]}>
      <Text variant="label" tone="muted" style={{ fontSize: Math.round(size * 0.36) }}>
        {initials(name)}
      </Text>
    </View>
  );
}
