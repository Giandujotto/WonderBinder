import { useCallback, useMemo, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { BinderCard, GAMES, listCards, type Game } from '../src/db/cards';
import { CardArt, GameEmblem, IconButton } from '../src/components/ui';
import { colors, radius, type } from '../src/theme';

export default function HomeScreen() {
  const db = useSQLiteContext();
  const [cards, setCards] = useState<BinderCard[]>([]);
  const { width } = useWindowDimensions();
  const tileWidth = (Math.min(width, 520) - 40 - 12) / 2;

  useFocusEffect(useCallback(() => {
    void listCards(db).then(setCards);
  }, [db]));

  const stats = useMemo(() => {
    const byGame = new Map<string, { copies: number; recent: BinderCard[] }>(GAMES.map((game) => [game.id, { copies: 0, recent: [] }]));
    for (const card of cards) {
      const entry = byGame.get(card.game);
      if (!entry) continue;
      entry.copies += card.quantity;
      if (entry.recent.length < 3 && card.imageUri) entry.recent.push(card);
    }
    return { byGame, total: cards.reduce((sum, card) => sum + card.quantity, 0), unique: cards.length };
  }, [cards]);

  const activeBinders = GAMES.filter((g) => (stats.byGame.get(g.id)?.copies ?? 0) > 0).length;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View style={styles.logo}>
            <View style={styles.logoBack} />
            <View style={styles.logoFront}><Text style={styles.logoLetter}>W</Text></View>
          </View>
          <Text style={styles.brand}>WonderBinder</Text>
          <IconButton label="⚙" accessibilityLabel="Impostazioni e integrazioni" onPress={() => router.push('/cardtrader')} />
        </View>

        <View style={styles.hero}>
          <Text style={type.eyebrow}>LA TUA COLLEZIONE</Text>
          <View style={styles.heroNumbers}>
            <Text style={styles.heroTotal}>{stats.total}</Text>
            <Text style={styles.heroUnit}>{stats.total === 1 ? 'carta' : 'carte'}</Text>
          </View>
          <Text style={type.caption}>{stats.unique} {stats.unique === 1 ? 'carta diversa' : 'carte diverse'} in {activeBinders} {activeBinders === 1 ? 'raccoglitore' : 'raccoglitori'} · tutto salvato sul telefono</Text>
        </View>

        <Text style={[type.heading, styles.sectionTitle]}>Raccoglitori</Text>
        <View style={styles.grid}>
          {GAMES.map((game) => {
            const entry = stats.byGame.get(game.id)!;
            return <BinderTile key={game.id} game={game} width={tileWidth} copies={entry.copies} recent={entry.recent} />;
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function BinderTile({ game, width, copies, recent }: { game: Game; width: number; copies: number; recent: BinderCard[] }) {
  const artWidth = width * 0.42;
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/binder', params: { game: game.id } })}
      style={({ pressed }) => [styles.tile, { width, backgroundColor: game.surface, borderColor: game.border }, pressed && styles.tilePressed]}
      accessibilityRole="button"
      accessibilityLabel={`${game.label}, ${copies} ${copies === 1 ? 'carta' : 'carte'}`}
    >
      <View style={[styles.tileGlow, { backgroundColor: game.color }]} />
      <View style={styles.fan}>
        {recent.length === 0 ? (
          <GameEmblem game={game} width={artWidth} style={styles.fanCenter} />
        ) : (
          recent.slice(0, 3).reverse().map((card, index, list) => {
            const offset = index - (list.length - 1) / 2;
            return (
              <CardArt
                key={card.id}
                uri={card.imageUri}
                game={game}
                width={artWidth}
                style={[styles.fanCard, { transform: [{ translateX: offset * artWidth * 0.42 }, { rotate: `${offset * 9}deg` }] }]}
              />
            );
          })
        )}
      </View>
      <View style={styles.tileFooter}>
        <Text style={styles.tileName} numberOfLines={1}>{game.label}</Text>
        <View style={styles.tileCountRow}>
          <Text style={[styles.tileCount, { color: game.color }]}>{copies}</Text>
          <Text style={styles.tileCountLabel}>{copies === 1 ? 'carta' : 'carte'}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 520, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8 },
  logo: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  logoBack: { position: 'absolute', width: 20, height: 28, borderRadius: 4, backgroundColor: '#F2A28F55', transform: [{ rotate: '16deg' }, { translateX: 5 }] },
  logoFront: { width: 20, height: 28, borderRadius: 4, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-8deg' }] },
  logoLetter: { color: colors.accentInk, fontSize: 14, fontWeight: '900', fontStyle: 'italic' },
  brand: { flex: 1, color: colors.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.3 },
  hero: { marginTop: 28, marginBottom: 30, padding: 20, borderRadius: radius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  heroNumbers: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6, marginBottom: 6 },
  heroTotal: { color: colors.text, fontSize: 52, fontWeight: '900', letterSpacing: -1.5 },
  heroUnit: { color: colors.textSecondary, fontSize: 18, fontWeight: '700' },
  sectionTitle: { marginBottom: 14 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { borderRadius: radius.lg, borderWidth: 1, overflow: 'hidden', paddingBottom: 14 },
  tilePressed: { opacity: 0.85, transform: [{ scale: 0.98 }] },
  tileGlow: { position: 'absolute', top: -60, alignSelf: 'center', width: 160, height: 120, borderRadius: 80, opacity: 0.12 },
  fan: { height: 150, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  fanCenter: { transform: [{ rotate: '-4deg' }] },
  fanCard: { position: 'absolute', borderWidth: 1, borderColor: '#00000055' },
  tileFooter: { paddingHorizontal: 14, marginTop: 8 },
  tileName: { color: colors.text, fontSize: 16, fontWeight: '800' },
  tileCountRow: { flexDirection: 'row', alignItems: 'baseline', gap: 5, marginTop: 2 },
  tileCount: { fontSize: 20, fontWeight: '900' },
  tileCountLabel: { color: colors.textSecondary, fontSize: 13 },
});
