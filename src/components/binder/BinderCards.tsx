import { memo } from 'react';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { BinderCard, Game } from '../../db/cards';
import type { ShownPrice } from '../../screens/binderPrices';
import type { SetMark } from '../../catalog/setMarks';
import { SetLine } from '../SetSymbol';
import { CardArt } from '../ui';
import { colors, radius, type } from '../../theme';

/** A card as shown: in a collection, `quantity` is the copies there and `owned` those in the binder. */
export type ShownCard = BinderCard & { owned?: number };

/** Copies a collection still needs, e.g. 4 wanted and 1 owned → 3. */
export const missingOf = (card: ShownCard) => Math.max(0, card.quantity - (card.owned ?? card.quantity));

/** "€ 1.20" for an exact match, "≈ € 1.20" when the price refers to a slightly different copy. */
function priceText(match: ShownPrice | undefined) {
  if (match === undefined) return null;
  if (match.price === null) return '€ —';
  return `${match.approximate ? '≈ ' : ''}€ ${match.price.toFixed(2)}`;
}

/**
 * The callbacks take the card, so the binder passes the same functions to every tile: with `memo`,
 * typing in the search box or changing a filter redraws only the tiles that really changed.
 */
type CardProps = {
  card: ShownCard;
  deck: boolean;
  /** "BANDITA", "LIM. 1"… in a deck with a format. */
  mark?: { label: string; severe: boolean } | null;
  game: Game;
  /** Code and symbol of the card's set. */
  set?: SetMark;
  price: ShownPrice | undefined;
  selected: boolean;
  selecting: boolean;
  onPress: (card: ShownCard) => void;
  onLongPress: (card: ShownCard) => void;
};

function SelectMark({ selected, color }: { selected: boolean; color: string }) {
  return (
    <View style={[styles.selectMark, selected && { backgroundColor: color, borderColor: color }]}>
      {selected ? <Text style={styles.selectCheck}>✓</Text> : null}
    </View>
  );
}

export const GridCard = memo(function GridCard({ card, deck, mark, game, width, price, selected, selecting, onPress, onLongPress }: CardProps & { width: number }) {
  const priceLabel = priceText(price);
  return (
    <Pressable onPress={() => onPress(card)} onLongPress={() => onLongPress(card)} delayLongPress={400} style={({ pressed }) => [styles.gridCard, { width }, pressed && styles.pressed]} accessibilityLabel={`${card.name}, ${card.quantity} copie`} accessibilityState={{ selected }}>
      <View>
        <CardArt uri={card.imageUri} game={game} width={width} style={selecting && !selected ? styles.dimmed : undefined} />
        {deck ? (
          <View style={[styles.qtyBadge, missingOf(card) > 0 && styles.qtyMissing]}><Text style={styles.qtyText}>{Math.min(card.owned ?? card.quantity, card.quantity)}/{card.quantity}</Text></View>
        ) : card.quantity > 1 && <View style={styles.qtyBadge}><Text style={styles.qtyText}>×{card.quantity}</Text></View>}
        {mark && <View style={[styles.legalMark, mark.severe && styles.qtyMissing]}><Text style={styles.legalText}>{mark.label}</Text></View>}
        {selecting && <View style={styles.selectCorner}><SelectMark selected={selected} color={game.color} /></View>}
      </View>
      <Text style={styles.gridName} numberOfLines={1}>{card.name}</Text>
      <Text style={styles.gridMeta} numberOfLines={1}>{priceLabel ?? card.collectorNumber ?? card.setName ?? ' '}</Text>
    </Pressable>
  );
});

export const ListCard = memo(function ListCard({ card, deck, mark, game, set, price, selected, selecting, onPress, onLongPress, onQuantity }: CardProps & { onQuantity: (card: ShownCard, delta: number) => void }) {
  const priceLabel = priceText(price);
  const altName = card.nameEn && card.nameEn !== card.name ? card.nameEn : null;
  return (
    <Pressable onPress={() => onPress(card)} onLongPress={() => onLongPress(card)} delayLongPress={400} style={({ pressed }) => [styles.listCard, selected && { borderColor: game.color }, pressed && styles.pressed]} accessibilityState={{ selected }}>
      {selecting && <SelectMark selected={selected} color={game.color} />}
      <CardArt uri={card.imageUri} game={game} width={54} />
      <View style={styles.listCopy}>
        <Text style={styles.listName} numberOfLines={1}>{card.name}</Text>
        {altName ? <Text style={styles.listAlt} numberOfLines={1}>{altName}</Text> : null}
        <SetLine name={card.setName} mark={set} number={card.collectorNumber} rest={[card.language?.toUpperCase()]} style={styles.listMeta} />
        <Text style={styles.listMeta} numberOfLines={1}>{[card.rarity, card.condition, card.foil ? 'Foil' : null].filter(Boolean).join(' · ')}</Text>
        {mark && <Text style={[styles.listMeta, { color: mark.severe ? colors.danger : '#F0CE7F', fontWeight: '800' }]}>{mark.label}</Text>}
        {deck && (
          <Text style={[styles.listMeta, missingOf(card) > 0 && { color: colors.danger }]} numberOfLines={1}>
            {missingOf(card) > 0 ? `Ne hai ${card.owned ?? 0} · mancano ${missingOf(card)}` : `Ne hai ${card.owned ?? card.quantity}`}
          </Text>
        )}
      </View>
      <View style={styles.listSide}>
        {selecting ? (
          <Text style={[styles.listQty, { color: game.color }]}>×{card.quantity}</Text>
        ) : (
          <View style={styles.stepper}>
            <Pressable onPress={() => onQuantity(card, -1)} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]} accessibilityLabel={card.quantity > 1 ? 'Togli una copia' : 'Rimuovi la carta'}>
              <Text style={styles.stepText}>{card.quantity > 1 ? '−' : '×'}</Text>
            </Pressable>
            <Text style={[styles.listQty, { color: game.color }]}>{card.quantity}</Text>
            <Pressable onPress={() => onQuantity(card, 1)} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]} accessibilityLabel="Aggiungi una copia">
              <Text style={styles.stepText}>+</Text>
            </Pressable>
          </View>
        )}
        {priceLabel ? <Text style={styles.listPrice}>{priceLabel}</Text> : null}
        {price?.note ? <Text style={styles.listPriceNote} numberOfLines={2}>{price.note}</Text> : null}
      </View>
    </Pressable>
  );
});

export function EmptyBinder({ game }: { game: Game }) {
  return (
    <View style={styles.empty}>
      <CardArt uri={null} game={game} width={110} style={styles.emptyArt} />
      <Text style={[type.heading, styles.centerText]}>Il raccoglitore {game.label} è vuoto</Text>
      <Text style={[type.body, styles.centerText]}>Cerca una carta per nome, in italiano o in inglese, oppure scattale una foto.</Text>
      <Pressable style={({ pressed }) => [styles.emptyButton, { backgroundColor: game.color }, pressed && styles.pressed]} onPress={() => router.push({ pathname: '/add-card', params: { game: game.id } })}>
        <Text style={styles.emptyButtonText}>＋ Aggiungi la prima carta</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.75 },
  gridCard: { marginBottom: 16 },
  qtyBadge: { position: 'absolute', right: 5, bottom: 5, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: '#000000B0' },
  qtyMissing: { backgroundColor: '#B8433D' },
  legalMark: { position: 'absolute', left: 5, bottom: 5, paddingHorizontal: 5, paddingVertical: 2, borderRadius: 6, backgroundColor: '#8A6414' },
  legalText: { color: colors.text, fontSize: 9, fontWeight: '900' },
  qtyText: { color: colors.text, fontSize: 11, fontWeight: '900' },
  gridName: { color: colors.text, fontSize: 12, fontWeight: '700', marginTop: 6 },
  gridMeta: { color: colors.muted, fontSize: 11, marginTop: 1 },
  listCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, marginBottom: 8, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  listCopy: { flex: 1, minWidth: 0, gap: 2 },
  listName: { color: colors.text, fontSize: 15, fontWeight: '800' },
  listAlt: { color: colors.textSecondary, fontSize: 12, fontStyle: 'italic' },
  listMeta: { color: colors.muted, fontSize: 12 },
  listSide: { alignItems: 'flex-end', gap: 4 },
  listQty: { fontSize: 16, fontWeight: '900' },
  listPriceNote: { color: colors.muted, fontSize: 11, textAlign: 'right', maxWidth: 96, marginTop: 2 },
  listPrice: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 12, paddingTop: 24, paddingHorizontal: 12 },
  emptyArt: { transform: [{ rotate: '-5deg' }], marginBottom: 8 },
  emptyButton: { minHeight: 50, paddingHorizontal: 20, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  emptyButtonText: { color: colors.accentInk, fontSize: 15, fontWeight: '900' },
  centerText: { textAlign: 'center' },
  selectMark: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#FFFFFFAA', backgroundColor: '#00000066', alignItems: 'center', justifyContent: 'center' },
  selectCheck: { color: colors.accentInk, fontSize: 13, fontWeight: '900' },
  selectCorner: { position: 'absolute', top: 5, left: 5 },
  dimmed: { opacity: 0.55 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: -1 },
});
