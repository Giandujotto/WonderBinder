import { useCallback, useMemo, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BinderCard, GAMES, listCards } from '../src/db/cards';

const COLORS = {
  background: '#22242A',
  surface: '#2C2F36',
  border: '#3D4048',
  text: '#E2DFD8',
  muted: '#A5A39F',
};

export default function HomeScreen() {
  const db = useSQLiteContext();
  const [cards, setCards] = useState<BinderCard[]>([]);

  const refreshCards = useCallback(async () => {
    setCards(await listCards(db));
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void refreshCards();
    }, [refreshCards]),
  );

  const counts = useMemo(() => {
    const byGame = new Map(GAMES.map((game) => [game.id, 0]));
    for (const card of cards) byGame.set(card.game, (byGame.get(card.game) ?? 0) + card.quantity);
    return { byGame, total: cards.reduce((sum, card) => sum + card.quantity, 0) };
  }, [cards]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <View style={styles.brandLine}>
            <View style={styles.logo}>
              <View style={styles.logoCardBack} />
              <View style={styles.logoCardFront}>
                <Text style={styles.logoLetter}>W</Text>
                <Text style={styles.logoSpark}>✦</Text>
              </View>
            </View>
            <View style={styles.brandCopy}>
              <Text style={styles.brandName}>WonderBinder</Text>
              <Text style={styles.brandCaption}>LA TUA COLLEZIONE, IN ORDINE</Text>
            </View>
          </View>
          <Text style={styles.totalCount}>{counts.total} {counts.total === 1 ? 'carta' : 'carte'} in archivio. Contate, promesso.</Text>
        </View>

        <View style={styles.sectionHeading}>
          <View>
            <Text style={styles.eyebrow}>SCEGLI IL RACCOGLITORE</Text>
            <Text style={styles.title}>I tuoi giochi</Text>
          </View>
          <Text style={styles.gameTotal}>04</Text>
        </View>

        <View style={styles.gameGrid}>
          {GAMES.map((game, index) => {
            const count = counts.byGame.get(game.id) ?? 0;
            return (
              <Pressable
                key={game.id}
                onPress={() => router.push({ pathname: '/binder', params: { game: game.id } })}
                style={({ pressed }) => [
                  styles.gameTile,
                  { backgroundColor: game.surface, borderColor: game.border },
                  pressed && styles.gameTilePressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${game.label}, ${count} ${count === 1 ? 'carta' : 'carte'}`}
              >
                <View style={[styles.gameBack, { borderColor: game.color }, game.id === 'magic' && styles.magicBack, game.id === 'yugioh' && styles.yugiohBack, game.id === 'onepiece' && styles.onepieceBack, game.id === 'pokemon' && styles.pokemonBack]}>
                  <View style={[styles.gameBackInner, { borderColor: `${game.color}99` }]}>
                    <Text style={[styles.gameBackSymbol, { color: game.color }]}>{game.symbol}</Text>
                  </View>
                </View>
                <View style={[styles.gameMark, { backgroundColor: `${game.color}20` }]}>
                  <Text style={[styles.gameSymbol, { color: game.color }]}>{game.symbol}</Text>
                </View>
                <Text style={styles.gameIndex}>0{index + 1}</Text>
                <Text style={styles.gameName} numberOfLines={2}>{game.label}</Text>
                <View style={styles.gameCountWrap}>
                  <Text style={[styles.gameCount, { color: game.color }]}>{count}</Text>
                  <Text style={styles.gameCountLabel}>{count === 1 ? 'carta' : 'carte'}</Text>
                </View>
                <Text style={[styles.chevron, { color: game.color }]}>↗</Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.footerNote}>WonderBinder · tutto resta sul tuo dispositivo</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  content: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 16, paddingBottom: 22 },
  header: { paddingBottom: 31, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  brandLine: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  logo: { width: 58, height: 58, borderRadius: 16, backgroundColor: '#302D37', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  logoCardBack: { position: 'absolute', width: 29, height: 39, borderRadius: 6, borderWidth: 1, borderColor: '#D29B9166', backgroundColor: '#3D3334', transform: [{ rotate: '14deg' }, { translateX: 6 }, { translateY: 2 }] },
  logoCardFront: { width: 29, height: 39, borderRadius: 6, borderWidth: 1, borderColor: '#B9A8D2', backgroundColor: '#393442', alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-9deg' }] },
  logoLetter: { color: '#E2DFD8', fontSize: 17, fontWeight: '900', fontStyle: 'italic' },
  logoSpark: { position: 'absolute', right: 3, top: 1, color: '#9ABBB2', fontSize: 6 },
  brandCopy: { flex: 1 },
  brandName: { color: COLORS.text, fontSize: 22, fontWeight: '900' },
  brandCaption: { color: COLORS.muted, fontSize: 8, fontWeight: '800', letterSpacing: 1.4, marginTop: 4 },
  totalCount: { color: COLORS.muted, fontSize: 9, marginTop: 14, marginLeft: 2 },
  sectionHeading: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 28, marginBottom: 14 },
  eyebrow: { color: COLORS.muted, fontSize: 8, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: COLORS.text, fontSize: 24, fontWeight: '800', marginTop: 5 },
  gameTotal: { color: '#77727E', fontSize: 12, fontWeight: '800', paddingBottom: 3 },
  gameGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12 },
  gameTile: { width: '47%', aspectRatio: 0.714, minWidth: 0, borderRadius: 16, borderWidth: 1, padding: 13, alignItems: 'flex-start', overflow: 'hidden' },
  gameTilePressed: { opacity: 0.78, transform: [{ scale: 0.98 }] },
  gameBack: { position: 'absolute', right: -10, bottom: -24, width: 88, height: 124, borderRadius: 10, borderWidth: 2, backgroundColor: '#25272D', transform: [{ rotate: '8deg' }], alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  magicBack: { backgroundColor: '#303A3A' },
  yugiohBack: { backgroundColor: '#373341' },
  onepieceBack: { backgroundColor: '#3D3334' },
  pokemonBack: { backgroundColor: '#3B372F' },
  gameBackInner: { width: 68, height: 104, borderRadius: 7, borderWidth: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF08' },
  gameBackSymbol: { fontSize: 31, fontWeight: '700', opacity: 0.75 },
  gameMark: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  gameSymbol: { fontSize: 22, fontWeight: '700' },
  gameIndex: { color: COLORS.muted, fontSize: 7, fontWeight: '800', letterSpacing: 1.1, marginTop: 11 },
  gameName: { color: COLORS.text, fontSize: 13, lineHeight: 16, fontWeight: '800', marginTop: 3 },
  gameCountWrap: { flexDirection: 'row', alignItems: 'baseline', gap: 4, marginTop: 'auto' },
  gameCount: { fontSize: 18, fontWeight: '900' },
  gameCountLabel: { color: COLORS.muted, fontSize: 8 },
  chevron: { position: 'absolute', right: 12, top: 10, fontSize: 14, fontWeight: '800' },
  footerNote: { color: '#77777B', fontSize: 8, textAlign: 'center', marginTop: 'auto', paddingTop: 27 },
});
