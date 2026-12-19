import { SQLiteProvider } from 'expo-sqlite';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { initializeDatabase } from '../src/db/cards';

export default function RootLayout() {
  return (
    <SQLiteProvider databaseName="wonderbinder.db" onInit={initializeDatabase}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: '#22242A' },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="binder" />
        <Stack.Screen name="add-card" />
        <Stack.Screen name="camera" />
        <Stack.Screen name="cardtrader" />
      </Stack>
    </SQLiteProvider>
  );
}
