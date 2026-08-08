import { Tabs } from 'expo-router';

import { tokens } from '@/src/theme/tokens';
import { tabRoutes } from '../routes';

export default function TabLayout() {
  return (
    <Tabs
      initialRouteName="cook"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: tokens.colors.primary,
        tabBarInactiveTintColor: tokens.colors.textMuted,
        tabBarStyle: {
          backgroundColor: tokens.colors.surface,
          borderTopColor: tokens.colors.border,
          minHeight: 60,
        },
      }}
    >
      {tabRoutes.map((route) => (
        <Tabs.Screen key={route.name} name={route.name} options={{ title: route.title }} />
      ))}
    </Tabs>
  );
}
