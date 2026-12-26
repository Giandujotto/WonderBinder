import { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppState, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { BinderCard, GAMES, listCards, type Game } from '../src/db/cards';
import { collectionSource, getCollectionPrices, SOURCE_NAMES, type CollectionPrices, type PriceSource } from '../src/catalog/collectionPrices';
import { getAlertPercent } from '../src/alertSetting';
import { listPriceAlerts, updatePriceAlerts, type PriceAlert } from '../src/db/alerts';
import { dayOf, lastPrices, recordPrices } from '../src/db/history';
import { CardArt, GameEmblem, IconButton } from '../src/components/ui';
import { chooseGames, READY_GAMES, useGameSettings } from '../src/games';
import WelcomeScreen from '../src/screens/welcome';
import { colors, radius, type } from '../src/theme';

export default function HomeScreen() {
  const db = useSQLiteContext();
  const [allCards, setCards] = useState<BinderCard[]>([]);
  const [loaded, setLoaded] = useState(false);
  /** Games switched off in the settings are left out of everything here, totals and prices included. */
  const settings = useGameSettings();
  const hiddenGames = settings?.hidden;
  const games = useMemo(() => (hiddenGames ? GAMES.filter((game) => !hiddenGames.has(game.id)) : []), [hiddenGames]);
  const cards = useMemo(() => (hiddenGames ? allCards.filter((card) => !hiddenGames.has(card.game)) : []), [allCards, hiddenGames]);
  const { width } = useWindowDimensions();
  // Rounded down: half a pixel too much would leave one tile per row.
  const tileWidth = Math.floor((Math.min(width, 520) - 40 - 12) / 2 - 0.5);
  const [prices, setPrices] = useState<CollectionPrices | null>(null);
  /** CardTrader with a token, otherwise Cardmarket; null until known. Read again on focus: the token is entered in the settings. */
  const [source, setSource] = useState<PriceSource | null>(null);
  /** Away from the home the search stops: the binder does its own, and what was found is saved. */
  const [focused, setFocused] = useState(false);

  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [alertPercent, setAlertPercent] = useState<number | null>(null);
  /** The prices are read again when the day changes, also if the app was left open. */
  const [today, setToday] = useState(() => dayOf(new Date()));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') setToday(dayOf(new Date())); });
    return () => subscription.remove();
  }, []);

  /** Three random cards with a picture per binder, drawn again each time the home comes back into view. */
  const [showcase, setShowcase] = useState<Map<string, BinderCard[]>>(() => new Map());

  useFocusEffect(useCallback(() => {
    setToday(dayOf(new Date()));
    setFocused(true);
    void collectionSource().then(setSource);
    void getAlertPercent().then(setAlertPercent);
    void listPriceAlerts(db).then(setAlerts);
    void listCards(db).then((found) => {
      setCards(found);
      setLoaded(true);
      setShowcase(pickShowcase(found));
    });
    return () => setFocused(false);
  }, [db]));

  // Binders from before the first-launch question: every game stays on and the question is never asked.
  const undecided = settings !== null && !settings.chosen;
  useEffect(() => {
    if (undecided && allCards.length > 0) void chooseGames(READY_GAMES.map((game) => game.id)).catch(() => undefined);
  }, [undecided, allCards.length]);

  // Each card's price is saved for a day, so this is cheap after the first time.
  const priceKey = cards.map((card) => `${card.id}:${card.externalId}:${card.setName}:${card.collectorNumber}:${card.rarity}:${card.language}:${card.condition}:${card.foil}:${card.quantity}`).join('|');
  useEffect(() => {
    let active = true;
    if (!loaded || alertPercent === null || !source || !focused) return undefined;
    void (async () => {
      // The last prices known at once, also offline; the ones just read take their place.
      const last = await lastPrices(db, source);
      const show = (known: CollectionPrices) => {
        if (active) setPrices({ ...last, ...Object.fromEntries(Object.entries(known).filter(([, item]) => item.price !== null)) });
      };
      show({});
      const found = await getCollectionPrices(source, cards, show, () => active);
      if (!active) return;
      show(found);
      // One value a day, for the trend.
      await recordPrices(db, cards, found, new Date(), games.filter((game) => !cards.some((card) => card.game === game.id)).map((game) => game.id), source);
      await updatePriceAlerts(db, cards, found, alertPercent);
      setAlerts(await listPriceAlerts(db));
    })().catch((error) => console.warn('Prices not read or saved', error));
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priceKey captures the relevant card fields.
  }, [priceKey, loaded, alertPercent, today, source, focused]);

  const stats = useMemo(() => {
    const byGame = new Map<string, { copies: number; value: number; priced: boolean }>(
      GAMES.map((game) => [game.id, { copies: 0, value: 0, priced: false }]),
    );
    let value = 0;
    let priced = false;
    for (const card of cards) {
      const entry = byGame.get(card.game);
      if (!entry) continue;
      entry.copies += card.quantity;
      const price = prices?.[card.id]?.price;
      if (price != null) {
        entry.value += price * card.quantity;
        entry.priced = true;
        value += price * card.quantity;
        priced = true;
      }
    }
    return { byGame, total: cards.reduce((sum, card) => sum + card.quantity, 0), unique: cards.length, value: priced ? value : null };
  }, [cards, prices]);

  const shownIds = useMemo(() => new Set(cards.map((card) => card.id)), [cards]);
  const shownAlerts = alerts.filter((alert) => shownIds.has(alert.cardId));
  const rising = shownAlerts.filter((alert) => alert.to > alert.from).length;

  const activeBinders = GAMES.filter((g) => (stats.byGame.get(g.id)?.copies ?? 0) > 0).length;

  // Nothing on screen until it is known which of the two to show.
  if (!settings || (undecided && !loaded)) return <View style={styles.safeArea} />;
  if (undecided && allCards.length === 0) return <WelcomeScreen />;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <Image source={require('../assets/icon.png')} style={styles.logo} accessibilityIgnoresInvertColors />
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
          {stats.value !== null && (
            <Pressable style={({ pressed }) => [styles.heroValue, pressed && styles.tilePressed]} onPress={() => router.push('/value')} accessibilityRole="button" accessibilityHint="Apre l’andamento del valore">
              <Text style={styles.heroValueLabel}>Valore stimato</Text>
              <Text style={styles.heroValueAmount}>{euro(stats.value)}</Text>
              <Text style={styles.heroValueSource}>Andamento ›</Text>
            </Pressable>
          )}
          {stats.value !== null && <Text style={type.caption}>{source ? `Prezzi ${SOURCE_NAMES[source]}` : ''}</Text>}
        </View>

        {shownAlerts.length > 0 && (
          <Pressable style={({ pressed }) => [styles.alert, pressed && styles.tilePressed]} onPress={() => router.push('/alerts')} accessibilityRole="button" accessibilityHint="Apre l’elenco delle carte">
            <Text style={styles.alertIcon}>{rising ? '📈' : '📉'}</Text>
            <Text style={styles.alertText}>{alertText(rising, shownAlerts.length - rising)}</Text>
            <Text style={styles.heroValueSource}>Vedi ›</Text>
          </Pressable>
        )}

        <Text style={[type.heading, styles.sectionTitle]}>Raccoglitori</Text>
        <View style={styles.grid}>
          {games.map((game) => {
            const entry = stats.byGame.get(game.id)!;
            return <BinderTile key={game.id} game={game} width={tileWidth} copies={entry.copies} recent={showcase.get(game.id) ?? []} value={entry.priced ? entry.value : null} />;
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function euro(value: number) {
  return `€ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "3 carte in forte rialzo", "2 carte in forte rialzo, 1 in forte calo". */
function alertText(up: number, down: number) {
  const count = (value: number) => `${value} ${value === 1 ? 'carta' : 'carte'}`;
  if (!down) return `${count(up)} in forte rialzo`;
  if (!up) return `${count(down)} in forte calo`;
  return `${count(up)} in forte rialzo, ${down} in forte calo`;
}

/** Up to three different cards with a picture for each game, in random order. */
function pickShowcase(cards: BinderCard[]) {
  const result = new Map<string, BinderCard[]>();
  const shuffled = cards.filter((card) => card.imageUri).map((card) => ({ card, key: Math.random() })).sort((a, b) => a.key - b.key);
  for (const { card } of shuffled) {
    const picks = result.get(card.game) ?? [];
    if (picks.length < 3 && !picks.some((pick) => pick.imageUri === card.imageUri)) picks.push(card);
    result.set(card.game, picks);
  }
  return result;
}

function BinderTile({ game, width, copies, recent, value }: { game: Game; width: number; copies: number; recent: BinderCard[]; value: number | null }) {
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
        {value !== null && <Text style={styles.tileValue} numberOfLines={1}>{euro(value)}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 520, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8 },
  logo: { width: 44, height: 44, borderRadius: radius.md },
  brand: { flex: 1, color: colors.text, fontSize: 20, fontWeight: '900', letterSpacing: -0.3 },
  hero: { marginTop: 28, marginBottom: 30, padding: 20, borderRadius: radius.xl, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  heroNumbers: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 6, marginBottom: 6 },
  heroTotal: { color: colors.text, fontSize: 52, fontWeight: '900', letterSpacing: -1.5 },
  heroValue: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 14, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
  heroValueLabel: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  heroValueAmount: { flex: 1, color: colors.accent, fontSize: 22, fontWeight: '900' },
  heroValueSource: { color: colors.accent, fontSize: 13, fontWeight: '700' },
  tileValue: { color: colors.textSecondary, fontSize: 13, fontWeight: '700', marginTop: 2 },
  heroUnit: { color: colors.textSecondary, fontSize: 18, fontWeight: '700' },
  alert: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: -14, marginBottom: 30, padding: 16, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.surfaceRaised },
  alertIcon: { fontSize: 22 },
  alertText: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '800' },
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
