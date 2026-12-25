import { useSetMarks } from '../catalog/setMarks';
import { SetLine } from './SetSymbol';
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { normalizeText } from '../catalog/cache';
import type { BinderCard, Game } from '../db/cards';
import { colors, radius, type } from '../theme';
import { CardArt } from './ui';

/**
 * Picks cards of the collection for a deck or group: no catalog search, only what is saved.
 * Starts from the copies already in the group, so it also changes or removes them.
 */
export function GroupCardPicker({ visible, game, title, deck, cards, current, onCancel, onConfirm }: {
  visible: boolean;
  game: Game;
  title: string;
  deck: boolean;
  /** The whole collection of this game. */
  cards: BinderCard[];
  /** Copies already in the group, by card id. */
  current: Map<number, number>;
  onCancel: () => void;
  /** Every card whose copies changed, 0 to take it out. */
  onConfirm: (changes: { id: number; quantity: number }[]) => void;
}) {
  const setMarks = useSetMarks(game.id);
  const [chosen, setChosen] = useState<Map<number, number>>(() => new Map(current));
  const [query, setQuery] = useState('');
  const [onlyChosen, setOnlyChosen] = useState(false);

  // Reset to the group each time the picker opens.
  const [openedWith, setOpenedWith] = useState<Map<number, number> | null>(null);
  if (visible && openedWith !== current) {
    setOpenedWith(current);
    setChosen(new Map(current));
    setQuery('');
    setOnlyChosen(false);
  }

  const shown = useMemo(() => {
    const q = normalizeText(query);
    return cards.filter((card) => {
      if (onlyChosen && !chosen.get(card.id)) return false;
      if (!q) return true;
      return [card.name, card.nameEn, card.nameIt, card.setName, card.collectorNumber].some((value) => normalizeText(value).includes(q));
    });
  }, [cards, query, onlyChosen, chosen]);

  /** The copies owned, or those the collection already asks for when they are more. */
  const mostOf = (card: BinderCard) => Math.max(card.quantity, current.get(card.id) ?? 0);
  const set = (card: BinderCard, quantity: number) => setChosen((map) => {
    const next = new Map(map);
    const value = Math.max(0, Math.min(mostOf(card), quantity));
    if (value) next.set(card.id, value); else next.delete(card.id);
    return next;
  });

  const changes = cards
    .map((card) => ({ id: card.id, quantity: chosen.get(card.id) ?? 0 }))
    .filter((change) => change.quantity !== (current.get(change.id) ?? 0));
  const total = [...chosen.values()].reduce((sum, value) => sum + value, 0);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <SafeAreaView style={styles.screen}>
        <View style={styles.header}>
          <Pressable onPress={onCancel} hitSlop={10} accessibilityRole="button"><Text style={styles.cancel}>Annulla</Text></Pressable>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <View style={styles.headerSpacer} />
        </View>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Filtra le tue carte per nome o set"
          placeholderTextColor={colors.muted}
          style={styles.search}
          autoCorrect={false}
        />
        <View style={styles.filterRow}>
          <Pressable onPress={() => setOnlyChosen(!onlyChosen)} style={[styles.toggle, onlyChosen && { borderColor: game.color }]} accessibilityRole="button">
            <Text style={[styles.toggleText, onlyChosen && { color: game.color }]}>Solo scelte</Text>
          </Pressable>
          <Text style={type.caption}>{shown.length} di {cards.length} carte · tocca per aggiungere</Text>
        </View>
        <FlatList
          data={shown}
          keyExtractor={(card) => String(card.id)}
          style={styles.listArea}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={<Text style={[type.body, styles.empty]}>{cards.length ? 'Nessuna carta trovata.' : 'La collezione è vuota: aggiungi prima qualche carta.'}</Text>}
          renderItem={({ item: card }) => {
            const value = chosen.get(card.id) ?? 0;
            // A deck usually wants one copy at a time, a group all the copies owned.
            const tapValue = value ? 0 : deck ? 1 : card.quantity;
            return (
              <Pressable onPress={() => set(card, tapValue)} style={[styles.row, value > 0 && { borderColor: game.color }]} accessibilityRole="button">
                <CardArt uri={card.imageUri} game={game} width={44} />
                <View style={styles.copy}>
                  <Text style={styles.name} numberOfLines={1}>{card.name}</Text>
                  <SetLine name={card.setName} mark={setMarks.get(card.setName ?? '')} number={card.collectorNumber} rest={[card.language?.toUpperCase(), card.foil ? 'Foil' : null]} style={styles.meta} />
                  <Text style={styles.meta}>Possiedi {card.quantity}</Text>
                </View>
                <View style={styles.stepper}>
                  <Pressable onPress={() => set(card, value - 1)} disabled={!value} style={[styles.stepButton, !value && styles.disabled]} hitSlop={6} accessibilityLabel="Una copia in meno"><Text style={styles.stepText}>−</Text></Pressable>
                  <Text style={[styles.value, value > 0 && { color: game.color }]}>{value}</Text>
                  <Pressable onPress={() => set(card, value + 1)} disabled={value >= mostOf(card)} style={[styles.stepButton, value >= mostOf(card) && styles.disabled]} hitSlop={6} accessibilityLabel="Una copia in più"><Text style={styles.stepText}>+</Text></Pressable>
                </View>
              </Pressable>
            );
          }}
        />
        <View style={styles.footer}>
          <Pressable
            onPress={() => onConfirm(changes)}
            disabled={!changes.length}
            style={({ pressed }) => [styles.confirm, { backgroundColor: game.color }, !changes.length && styles.disabled, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={styles.confirmText}>{changes.length ? `Salva · ${total} ${total === 1 ? 'copia' : 'copie'} in totale` : 'Nessuna modifica'}</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  cancel: { color: colors.muted, fontSize: 15, fontWeight: '700', minWidth: 64 },
  title: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 17, fontWeight: '900' },
  headerSpacer: { minWidth: 64 },
  search: { minHeight: 44, marginHorizontal: 16, color: colors.text, fontSize: 15, paddingHorizontal: 12, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  toggle: { minHeight: 32, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, justifyContent: 'center' },
  toggleText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  listArea: { flex: 1 },
  list: { paddingHorizontal: 16, paddingBottom: 16, gap: 8 },
  empty: { textAlign: 'center', marginTop: 32, color: colors.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  copy: { flex: 1, gap: 2 },
  name: { color: colors.text, fontSize: 15, fontWeight: '800' },
  meta: { color: colors.muted, fontSize: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 18, fontWeight: '800' },
  value: { minWidth: 22, textAlign: 'center', color: colors.text, fontSize: 15, fontWeight: '900' },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.75 },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: colors.border },
  confirm: { minHeight: 50, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  confirmText: { color: colors.accentInk, fontSize: 16, fontWeight: '900' },
});
