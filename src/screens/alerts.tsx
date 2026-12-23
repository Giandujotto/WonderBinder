import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CardArt, ScreenHeader, SectionLabel } from '../components/ui';
import { ALERT_DAYS, listPriceAlerts, markAlertsSeen, type PriceAlert } from '../db/alerts';
import { getGame, listCards, type BinderCard } from '../db/cards';
import { useHiddenGames } from '../games';
import { colors, radius, type } from '../theme';

const euro = (value: number) => `€ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "+80%", "−40%", or "×2,5" from a doubling on. */
function changeLabel({ from, to }: PriceAlert): string {
  if (to >= from * 2) return `×${(Math.floor((to / from) * 10 + 1e-9) / 10).toLocaleString('it-IT')}`;
  return `${to > from ? '+' : '−'}${Math.round((Math.abs(to - from) / from) * 100)}%`;
}

/** The cards whose price moved a lot. Opening it marks them as seen; they stay listed until it is closed. */
export default function AlertsScreen() {
  const db = useSQLiteContext();
  const hidden = useHiddenGames();
  const [items, setItems] = useState<{ alert: PriceAlert; card: BinderCard }[] | null>(null);

  useEffect(() => {
    if (!hidden || items) return undefined;
    let active = true;
    void Promise.all([listPriceAlerts(db), listCards(db)]).then(async ([alerts, cards]) => {
      if (!active) return;
      const byId = new Map(cards.map((card) => [card.id, card]));
      const shown = alerts.flatMap((alert) => {
        const card = byId.get(alert.cardId);
        return card && !hidden.has(card.game) ? [{ alert, card }] : [];
      });
      setItems(shown);
      await markAlertsSeen(db, shown.map((item) => item.alert));
    }).catch((error) => console.warn('Price alerts not read', error));
    return () => { active = false; };
  }, [db, hidden, items]);

  const block = (title: string, list: { alert: PriceAlert; card: BinderCard }[], color: string) => list.length > 0 && (
    <View style={styles.block}>
      <SectionLabel>{title}</SectionLabel>
      <View style={styles.panel}>
        {list.map(({ alert, card }) => (
          <Pressable key={card.id} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" onPress={() => router.push({ pathname: '/add-card', params: { game: card.game, cardId: String(card.id) } })}>
            <CardArt uri={card.imageUri} game={getGame(card.game)} width={40} />
            <View style={styles.copy}>
              <Text style={styles.name} numberOfLines={1}>{card.name}</Text>
              <Text style={type.caption} numberOfLines={1}>{[card.setName, card.quantity > 1 ? `${card.quantity} copie` : ''].filter(Boolean).join(' · ')}</Text>
              <Text style={type.label} numberOfLines={1}>{euro(alert.from)} → {euro(alert.to)}</Text>
            </View>
            <Text style={[styles.change, { color }, alert.to >= alert.from * 2 && [styles.double, { borderColor: color, backgroundColor: `${color}22` }]]}>{changeLabel(alert)}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <ScreenHeader eyebrow="LA TUA COLLEZIONE" title="Avvisi sui prezzi" />
        {items && (items.length ? (
          <Text style={type.body}>Movimenti forti negli ultimi {ALERT_DAYS} giorni, prezzo per una copia. Ogni carta torna qui solo se si muove ancora molto.</Text>
        ) : (
          <Text style={type.body}>Nessun movimento forte da vedere.</Text>
        ))}
        {block('IN FORTE RIALZO', (items ?? []).filter(({ alert }) => alert.to > alert.from), colors.success)}
        {block('IN FORTE CALO', (items ?? []).filter(({ alert }) => alert.to < alert.from), colors.danger)}
        <Text style={[type.caption, styles.note]}>La soglia si cambia dalle impostazioni.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 720, alignSelf: 'center' },
  block: { marginTop: 20 },
  panel: { gap: 14, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pressed: { opacity: 0.6 },
  copy: { flex: 1, minWidth: 0, gap: 1 },
  name: { color: colors.text, fontSize: 14, fontWeight: '700' },
  change: { fontSize: 15, fontWeight: '900' },
  double: { borderWidth: 1, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  note: { marginTop: 18 },
});
