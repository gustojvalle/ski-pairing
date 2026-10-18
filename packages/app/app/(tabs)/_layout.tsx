import { Tabs } from 'expo-router';
import { hairline, spacing, useTheme } from '../../theme';

/** Text-only tab bar: no icon set to maintain, no emoji standing in for one. */
export default function TabsLayout() {
  const t = useTheme();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.fg,
        tabBarInactiveTintColor: t.colors.fgFaint,
        tabBarStyle: {
          backgroundColor: t.colors.bg,
          borderTopWidth: hairline,
          borderTopColor: t.colors.line,
          elevation: 0,
          height: 56 + spacing.md,
          paddingTop: spacing.sm,
        },
        tabBarLabelStyle: { ...t.type.label, marginTop: 0 },
        tabBarIconStyle: { display: 'none' },
      }}
    >
      <Tabs.Screen name="map" options={{ title: 'Map' }} />
      <Tabs.Screen name="events" options={{ title: 'Meet-ups' }} />
      <Tabs.Screen name="profile" options={{ title: 'You' }} />
    </Tabs>
  );
}
