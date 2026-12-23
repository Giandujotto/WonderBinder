import { useCallback, useMemo, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { LineChart } from '../components/Charts';
import { CardArt, Chip, ScreenHeader, SectionLabel } from '../components/ui';
import { GAMES, getGame, listCards, type BinderCard, type GameId } from '../db/cards';
import { dayOf, listPriceHistory, listValueHistory, priceChanges, valueByDay, type PriceChange, type PricePoint, type ValuePoint } from '../db/history';
import { useHiddenGames } from '../games';
import { colors, radius, type } from '../theme';

const PERIODS = [{ days: 30, label: '30 giorni' }, { days: 90, label: '3 mesi' }, { days: 365, label: '1 anno' }];
const euro = (value: number) => `€ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signed = (value: number) => `${value > 0 ? '+' : '−'}${euro(Math.abs(value))}`;

/** The value of the collection over time and the cards that moved the most. */
export default function ValueScreen() {
  const db = useSQLiteContext();
  const hidden = useHiddenGames();
  const [cards, setCards] = useState<BinderCard[]>([]);
  const [values, setValues] = useState<ValuePoint[] | null>(null);
  const [prices, setPrices] = useState<PricePoint[]>([]);
  const [days, setDays] = useState(30);
  const [only, setOnly] = useState<GameId | null>(null);
  useFocusEffect(useCallback(() => {
    void Promise.all([listCards(db), listValueHistory(db), listPriceHistory(db)]).then(([foundCards, foundValues, foundPrices]) => {
      setCards(foundCards);
      setPrices(foundPrices);
      setValues(foundValues);
    });
  }, [db]));

  const games = GAMES.filter((game) => !hidden?.has(game.id) && values?.some((point) => point.game === game.id));
  const [today] = useState(() => new Date());
  const since = dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  const wanted = new Set<GameId>(only ? [only] : games.map((game) => game.id));
  const points = values ? valueByDay(values, wanted, since) : [];
  const byId = useMemo(() => new Map(cards.map((card) => [card.id, card])), [cards]);
  const changes = priceChanges(prices, since).filter((change) => { const card = byId.get(change.cardId); return card && wanted.has(card.game); });
  const up = changes.filter((change) => change.difference > 0).sort((a, b) => b.difference - a.difference).slice(0, 5);
  const down = changes.filter((change) => change.difference < 0).sort((a, b) => a.difference - b.difference).slice(0, 5);
  const total = points.length > 1 ? points[points.length - 1].value - points[0].value : 0;

  const renderChange = (change: PriceChange) => {
    const card = byId.get(change.cardId);
    if (!card) return null;
    return (
      <Pressable key={change.cardId} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" onPress={() => router.push({ pathname: '/add-card', params: { game: card.game, cardId: String(card.id) } })}>
        <CardArt uri={card.imageUri} game={getGame(card.game)} width={34} />
        <View style={styles.copy}>
          <Text style={styles.name} numberOfLines={1}>{card.name}</Text>
          <Text style={type.caption} numberOfLines={1}>{euro(change.from)} → {euro(change.to)}</Text>
        </View>
        <Text style={[styles.change, { color: change.difference > 0 ? colors.success : colors.danger }]}>{signed(change.difference)}</Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <ScreenHeader eyebrow="LA TUA COLLEZIONE" title="Andamento del valore" />
        <View style={styles.chips}>
          {PERIODS.map((period) => <Chip key={period.days} label={period.label} active={days === period.days} onPress={() => setDays(period.days)} />)}
        </View>
        {games.length > 1 && (
          <View style={styles.chips}>
            <Chip label="Tutti" active={!only} onPress={() => setOnly(null)} />
            {games.map((game) => <Chip key={game.id} label={game.label} active={only === game.id} color={game.color} onPress={() => setOnly(game.id)} />)}
          </View>
        )}
        {values && (
          <View style={styles.panel}>
            {points.length > 1 ? (
              <>
                <LineChart points={points} color={only ? getGame(only).color : colors.accent} />
                <Text style={type.caption}>{total ? `${signed(total)} nel periodo, comprese le carte aggiunte e tolte.` : 'Nessuna variazione nel periodo.'}</Text>
              </>
            ) : (
              <Text style={type.body}>
                {points.length === 1 ? `Oggi vale ${euro(points[0].value)}. ` : ''}Il valore viene salvato ogni giorno in cui apri l’app: il grafico compare dal secondo giorno.
              </Text>
            )}
          </View>
        )}
        {up.length > 0 && <View style={styles.block}><SectionLabel>SALITE DI PIÙ</SectionLabel><View style={styles.panel}>{up.map(renderChange)}</View></View>}
        {down.length > 0 && <View style={styles.block}><SectionLabel>SCESE DI PIÙ</SectionLabel><View style={styles.panel}>{down.map(renderChange)}</View></View>}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 720, alignSelf: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  block: { marginTop: 20 },
  panel: { gap: 12, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pressed: { opacity: 0.6 },
  copy: { flex: 1, minWidth: 0 },
  name: { color: colors.text, fontSize: 14, fontWeight: '700' },
  change: { fontSize: 14, fontWeight: '900' },
});
