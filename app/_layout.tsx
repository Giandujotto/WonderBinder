import { useEffect } from 'react';
import { SQLiteProvider } from 'expo-sqlite';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { initializeDatabase } from '../src/db/cards';
import { pruneCatalogCache } from '../src/catalog/cache';
import { colors } from '../src/theme';

export default function RootLayout() {
  // Expired catalog answers are removed once per start, after the first screen is up.
  useEffect(() => {
    const timer = setTimeout(() => { void pruneCatalogCache().catch(() => undefined); }, 3000);
    return () => clearTimeout(timer);
  }, []);

  return (
    <SQLiteProvider databaseName="wonderbinder.db" onInit={initializeDatabase}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="binder" />
        <Stack.Screen name="add-card" />
        <Stack.Screen name="camera" />
        <Stack.Screen name="scan-review" />
        <Stack.Screen name="cardtrader" />
        <Stack.Screen name="deck" />
        <Stack.Screen name="sets" />
        <Stack.Screen name="value" />
        <Stack.Screen name="alerts" />
      </Stack>
    </SQLiteProvider>
  );
}
