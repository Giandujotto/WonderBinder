import { useSetMarks, withCode } from '../catalog/setMarks';
import { SetSymbol } from '../components/SetSymbol';
import { useCallback, useState } from 'react';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, FlatList, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { loadMissingCards, loadSetProgress, type SetCard, type SetProgress } from '../catalog/setProgress';
import { CardArt, Chip, ScreenHeader } from '../components/ui';
import { getGame, listCards } from '../db/cards';
import { colors, radius, type } from '../theme';

/** How complete each set is, and the numbers still missing of the chosen one. */
export default function SetsScreen() {
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ game?: string }>();
  const game = getGame(params.game);
  const [sets, setSets] = useState<SetProgress[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<SetProgress | null>(null);
  const [missing, setMissing] = useState<{ key: string; cards: SetCard[] | null } | null>(null);

  const load = useCallback(() => {
    setFailed(false);
    listCards(db, game.id).then((cards) => loadSetProgress(db, game.id, cards)).then(setSets).catch(() => setFailed(true));
  }, [db, game.id]);
  useFocusEffect(load);
  const setMarks = useSetMarks(game.id);

  const toggle = (set: SetProgress) => {
    if (open?.key === set.key) { setOpen(null); return; }
    setOpen(set);
    setMissing(null);
    loadMissingCards(db, game.id, set)
      .then((cards) => setMissing({ key: set.key, cards }))
      .catch(() => setMissing({ key: set.key, cards: null }));
  };
  const shownMissing = open && missing?.key === open.key ? missing : null;
  const list = shownMissing?.cards ?? [];

  const renderSet = (set: SetProgress) => {
    const share = set.total ? set.owned.size / set.total : 0;
    return (
      <Pressable key={set.key} onPress={() => toggle(set)} disabled={!set.total} style={({ pressed }) => [styles.set, open?.key === set.key && { borderColor: game.color }, pressed && styles.pressed]} accessibilityRole="button">
        <View style={styles.setTop}>
          <SetSymbol uri={setMarks.get(set.name)?.icon} size={20} color={colors.text} />
          <Text style={styles.setName} numberOfLines={2}>{withCode(set.name, setMarks.get(set.name)?.code ?? (game.id === 'yugioh' || game.id === 'onepiece' ? set.key : undefined))}</Text>
          <Text style={[styles.setCount, { color: share >= 1 ? colors.success : game.color }]}>{set.total ? `${set.owned.size}/${set.total}` : set.extras}</Text>
        </View>
        {set.total > 0 && <View style={styles.track}><View style={{ width: `${Math.min(100, share * 100)}%`, height: 6, borderRadius: 3, backgroundColor: share >= 1 ? colors.success : game.color }} /></View>}
        <Text style={type.caption}>
          {!set.total ? 'Serie sempre aperta: niente da completare' : [set.released?.slice(0, 4), share >= 1 ? 'completo' : `${Math.floor(share * 100)}%`, set.extras ? `+ ${set.extras} ${set.extras === 1 ? 'speciale' : 'speciali'} fuori numerazione` : null].filter(Boolean).join(' · ')}
        </Text>
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <FlatList
        data={list}
        keyExtractor={(card) => card.number}
        contentContainerStyle={styles.content}
        ListHeaderComponent={(
          <View>
            <ScreenHeader eyebrow={game.label.toUpperCase()} title="Completamento set" />
            {failed ? (
              <View style={styles.center}>
                <Text style={[type.body, styles.centerText]}>Non riesco a leggere gli elenchi dei set. Controlla la connessione.</Text>
                <Chip label="Riprova" active={false} onPress={load} />
              </View>
            ) : !sets ? <ActivityIndicator color={game.color} /> : sets.length === 0 ? (
              <Text style={[type.body, styles.centerText]}>Aggiungi qualche carta: qui vedrai quanto manca per completare ogni set.</Text>
            ) : (open ? sets.filter((set) => set.key === open.key) : sets).map(renderSet)}
            {open && (
              <View style={styles.actions}>
                <Chip label="‹ Tutti i set" active={false} onPress={() => setOpen(null)} />
                {list.length > 0 && <Chip label="Condividi le mancanti" active={false} color={game.color} onPress={() => void Share.share({ message: [`Mi mancano di ${open.name}:`, ...list.map((card) => `${card.number} ${card.name}`)].join('\n') }).catch(() => undefined)} />}
              </View>
            )}
            {open && !shownMissing && <ActivityIndicator color={game.color} style={styles.loading} />}
            {shownMissing?.cards === null && <Text style={type.body}>Elenco non disponibile adesso. Riprova più tardi.</Text>}
            {shownMissing?.cards?.length === 0 && <Text style={styles.done}>✓ Le hai tutte</Text>}
            {list.length > 0 && <Text style={[type.label, styles.listTitle]}>{list.length === 1 ? 'Ne manca 1' : `Ne mancano ${list.length}`}</Text>}
          </View>
        )}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <CardArt uri={item.imageUrl} game={game} width={34} />
            <Text style={styles.number}>{item.number}</Text>
            <Text style={styles.name} numberOfLines={2}>{item.name}</Text>
          </View>
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 720, alignSelf: 'center' },
  set: { gap: 8, padding: 14, marginBottom: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  setTop: { flexDirection: 'row', alignItems: 'baseline', gap: 10 },
  setName: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '800' },
  setCount: { fontSize: 15, fontWeight: '900' },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  pressed: { opacity: 0.75 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 },
  loading: { marginTop: 10 },
  done: { color: colors.success, fontSize: 15, fontWeight: '800' },
  listTitle: { marginBottom: 8 },
  center: { alignItems: 'center', gap: 12 },
  centerText: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  number: { minWidth: 40, color: colors.muted, fontSize: 13, fontWeight: '700' },
  name: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '600' },
});
