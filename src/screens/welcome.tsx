import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GameEmblem } from '../components/ui';
import type { GameId } from '../db/cards';
import { chooseGames, COMING_SOON, READY_GAMES } from '../games';
import { colors, radius, type } from '../theme';

/** First launch, with an empty binder: which games to show. Can be changed later in the settings. */
export default function WelcomeScreen() {
  const [picked, setPicked] = useState<GameId[]>([]);
  const toggle = (id: GameId) => setPicked((current) => (current.includes(id) ? current.filter((other) => other !== id) : [...current, id]));

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Image source={require('../../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
        <Text style={type.eyebrow}>BENVENUTO IN WONDERBINDER</Text>
        <Text style={[type.title, styles.title]}>Cosa collezioni?</Text>
        <Text style={[type.body, styles.intro]}>Scegli i giochi da mostrare. Puoi cambiarli quando vuoi dalle impostazioni.</Text>

        <View style={styles.list}>
          {READY_GAMES.map((game) => {
            const active = picked.includes(game.id);
            return (
              <Pressable
                key={game.id}
                onPress={() => toggle(game.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                accessibilityLabel={game.fullLabel}
                style={({ pressed }) => [styles.row, active && { backgroundColor: game.surface, borderColor: game.color }, pressed && styles.pressed]}
              >
                <GameEmblem game={game} width={36} />
                <Text style={styles.name}>{game.fullLabel}</Text>
                <View style={[styles.check, active && { backgroundColor: game.color, borderColor: game.color }]}>
                  {active && <Text style={styles.checkMark}>✓</Text>}
                </View>
              </Pressable>
            );
          })}
          {COMING_SOON.map((game) => (
            <View key={game.id} style={[styles.row, styles.soon]} accessible accessibilityLabel={`${game.fullLabel}, coming soon`}>
              <GameEmblem game={game} width={36} />
              <Text style={styles.name}>{game.fullLabel}</Text>
              <Text style={styles.soonLabel}>Coming soon</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <View style={styles.footer}>
        <Pressable
          onPress={() => void chooseGames(picked).catch(() => undefined)}
          disabled={!picked.length}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, !picked.length && styles.disabled, pressed && styles.pressed]}
        >
          <Text style={styles.buttonText}>{picked.length ? 'Inizia' : 'Scegli almeno un gioco'}</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16, width: '100%', maxWidth: 520, alignSelf: 'center' },
  logo: { width: 52, height: 52, borderRadius: radius.md, marginBottom: 14 },
  title: { marginTop: 6 },
  intro: { marginTop: 8 },
  list: { marginTop: 18, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  name: { flex: 1, color: colors.text, fontSize: 16, fontWeight: '800' },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: colors.accentInk, fontSize: 14, fontWeight: '900' },
  soon: { opacity: 0.5 },
  soonLabel: { color: colors.textSecondary, fontSize: 12, fontWeight: '800' },
  footer: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, width: '100%', maxWidth: 520, alignSelf: 'center' },
  button: { minHeight: 54, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.accentInk, fontSize: 16, fontWeight: '900' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
});
