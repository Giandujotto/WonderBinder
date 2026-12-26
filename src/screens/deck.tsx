import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useCatalogProviders } from '../catalog';
import type { CardData } from '../catalog/cardData';
import { collectionSource, getCollectionPrices, SOURCE_NAMES, type CollectionPrices, type PriceSource } from '../catalog/collectionPrices';
import { loadGameData } from '../catalog/gameData';
import { BarChart, ShareBars } from '../components/Charts';
import { CardArt, Chip, ScreenHeader, SectionLabel } from '../components/ui';
import { getGame, type Game } from '../db/cards';
import { setGroupFormat } from '../db/groups';
import { loadDeck, toDeckCards, type LoadedDeck } from '../decks/deckData';
import { importDeckList } from '../decks/import';
import { deckListText, parseDeckList, ydkText } from '../decks/list';
import { chanceOfOne, checkDeck, deckStats, drawPile, FORMATS, GENESYS_CAP, HAND_SIZE, isExtraDeck, shuffled, type DeckCard } from '../decks/rules';
import { notify } from '../dialogs';
import { colors, radius, type } from '../theme';

const euro = (value: number) => `€ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const share = (message: string, title: string) => Share.share({ message, title }).catch(() => notify('Condivisione non riuscita', 'Riprova.'));

export default function DeckScreen() {
  const db = useSQLiteContext();
  const providers = useCatalogProviders();
  const params = useLocalSearchParams<{ game?: string; group?: string }>();
  const game = getGame(params.game);
  const groupId = Number(params.group);
  const [deck, setDeck] = useState<LoadedDeck | null>(null);
  const [gone, setGone] = useState(false);
  const [data, setData] = useState<Map<string, CardData> | null>(null);
  const [offline, setOffline] = useState(false);
  const [prices, setPrices] = useState<CollectionPrices | null>(null);
  const [source, setSource] = useState<PriceSource>('cardmarket');
  /** Each reading of the prices stops when another starts or the screen is left. */
  const reading = useRef(0);

  const refresh = useCallback(async () => {
    const found = await loadDeck(db, game.id, groupId);
    setDeck(found);
    setGone(!found);
    if (!found) return;
    const cards = found.rows.map((row) => row.card);
    const turn = ++reading.current;
    const isActive = () => reading.current === turn;
    const show = (known: CollectionPrices) => { if (isActive()) setPrices(known); };
    void collectionSource().then((from) => {
      if (isActive()) setSource(from);
      return getCollectionPrices(from, cards, show, isActive);
    }).then(show).catch(() => undefined);
    try {
      setData(await loadGameData(db, cards));
      setOffline(false);
    } catch {
      setData(new Map());
      setOffline(true);
    }
  }, [db, game.id, groupId]);
  useFocusEffect(useCallback(() => {
    void refresh();
    return () => { reading.current += 1; };
  }, [refresh]));

  const cards = useMemo(() => (deck && data ? toDeckCards(deck.rows, data) : null), [deck, data]);
  const format = deck?.group.format ?? null;
  const report = useMemo(() => (cards && format ? checkDeck(game.id, format, cards) : null), [cards, format, game.id]);
  const stats = useMemo(() => (cards ? deckStats(game.id, cards) : null), [cards, game.id]);

  const counted = deck?.rows.filter((row) => row.role !== 'maybe') ?? [];
  const missing = counted.filter((row) => row.copies > row.owned).map((row) => ({ row, copies: row.copies - row.owned, price: prices?.[row.card.id]?.price ?? null }));
  const missingCopies = missing.reduce((sum, item) => sum + item.copies, 0);
  const cost = missing.reduce((sum, item) => sum + (item.price ?? 0) * item.copies, 0);
  const value = counted.reduce((sum, row) => sum + (prices?.[row.card.id]?.price ?? 0) * row.copies, 0);
  const unpriced = missing.filter((item) => item.price === null).length;

  const chooseFormat = async (id: string | null) => {
    if (!deck) return;
    await setGroupFormat(db, groupId, id);
    setDeck({ ...deck, group: { ...deck.group, format: id } });
  };

  const exportCards = () => counted.concat(deck?.rows.filter((row) => row.role === 'maybe') ?? []).map((row) => {
    const own = cards?.find((card) => card.id === row.card.id)?.data;
    return {
      copies: row.copies,
      role: game.id === 'yugioh' && row.role === 'main' && isExtraDeck(own) ? 'extra' as const : row.role,
      nameEn: own?.nameEn || row.card.nameEn || row.card.name,
      code: row.card.collectorNumber,
      passcode: row.card.externalId?.split(':')[0],
    };
  });
  const shareList = () => share(deckListText(game.id, exportCards()), deck?.group.name ?? 'Deck');
  const shareYdk = () => {
    const text = ydkText(exportCards());
    if (text) void share(text, `${deck?.group.name ?? 'Deck'}.ydk`);
    else notify('Lista YDK non disponibile', 'Alcune carte sono state inserite a mano e non hanno un codice. Usa la lista normale.');
  };
  const shareMissing = () => share(
    [`Mi mancano per ${deck?.group.name ?? 'il deck'}:`, ...missing.map(({ row, copies }) => `${copies} ${row.card.name}${row.card.nameEn && row.card.nameEn !== row.card.name ? ` (${row.card.nameEn})` : ''}`), ...(cost ? [`Totale stimato: ${euro(cost)}`] : [])].join('\n'),
    'Carte che mancano',
  );

  if (!deck) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.content}><ScreenHeader eyebrow="RACCOLTA" title={gone ? 'Raccolta non trovata' : 'Deck'} /></View>
        {!gone && <ActivityIndicator color={game.color} />}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <ScreenHeader eyebrow={`${game.label.toUpperCase()} · STRUMENTI`} title={deck.group.name} />

          <Block title="FORMATO">
            <View style={styles.chips}>
              <Chip label="Nessuno" active={!format} color={game.color} onPress={() => void chooseFormat(null)} />
              {FORMATS[game.id].map((item) => <Chip key={item.id} label={item.label} active={format === item.id} color={game.color} onPress={() => void chooseFormat(item.id)} />)}
            </View>
            {!format && <Text style={type.caption}>Scegli un formato per controllare numero di carte, copie, colori e carte bandite. Senza formato resta una semplice raccolta.</Text>}
          </Block>

          {format && (
            <Block title="CONTROLLO">
              {!report ? <ActivityIndicator color={game.color} /> : (
                <>
                  <Text style={styles.counts}>
                    {[
                      report.counts.commander ? `Comandante ${report.counts.commander}` : null,
                      `${game.id === 'yugioh' ? 'Main' : 'Mazzo'} ${report.counts.main}`,
                      report.counts.extra ? `Extra ${report.counts.extra}` : null,
                      report.counts.side ? `Side ${report.counts.side}` : null,
                      report.points !== undefined ? `Punti ${report.points}/${GENESYS_CAP}` : null,
                    ].filter(Boolean).join('  ·  ')}
                  </Text>
                  {report.problems.length === 0
                    ? <Text style={styles.good}>✓ Nessun problema trovato</Text>
                    : report.problems.map((problem) => <Text key={problem.text} style={styles.problem}>• {problem.text}</Text>)}
                  {report.notes.map((note) => <Text key={note} style={type.caption}>{note}</Text>)}
                  {offline && <Text style={type.caption}>Senza connessione: alcune carte non sono state controllate.</Text>}
                </>
              )}
            </Block>
          )}

          <Block title="VALORE E CARTE CHE MANCANO">
            <View style={styles.numbers}>
              <View><Text style={styles.number}>{prices ? euro(value) : '…'}</Text><Text style={type.caption}>valore · {SOURCE_NAMES[source]}</Text></View>
              <View><Text style={[styles.number, missingCopies > 0 && { color: colors.danger }]}>{missingCopies}</Text><Text style={type.caption}>{missingCopies === 1 ? 'copia da trovare' : 'copie da trovare'}</Text></View>
              {missingCopies > 0 && <View><Text style={styles.number}>{prices ? euro(cost) : '…'}</Text><Text style={type.caption}>per completarlo</Text></View>}
            </View>
            {missing.map(({ row, copies, price }) => (
              <Pressable key={row.key} style={({ pressed }) => [styles.row, pressed && styles.pressed]} onPress={() => router.push({ pathname: '/add-card', params: { game: game.id, cardId: String(row.card.id) } })} accessibilityRole="button">
                <CardArt uri={row.card.imageUri} game={game} width={34} />
                <View style={styles.rowCopy}>
                  <Text style={styles.rowName} numberOfLines={1}>{row.card.name}</Text>
                  <Text style={type.caption} numberOfLines={1}>{[row.card.setName, row.card.collectorNumber].filter(Boolean).join(' · ')}</Text>
                </View>
                <Text style={styles.rowSide}>×{copies}{price !== null ? `  ${euro(price)}` : ''}</Text>
              </Pressable>
            ))}
            {unpriced > 0 && prices && <Text style={type.caption}>{unpriced} senza prezzo, non {unpriced === 1 ? 'contata' : 'contate'} nel totale.</Text>}
            <View style={styles.chips}>
              <Chip label="＋ Carta che non ho" active={false} color={game.color} onPress={() => router.push({ pathname: '/add-card', params: { game: game.id, groupId: String(groupId) } })} />
              {missingCopies > 0 && <Chip label="Condividi la lista" active={false} color={game.color} onPress={() => void shareMissing()} />}
            </View>
          </Block>

          {deck.shared.length > 0 && (
            <Block title="COPIE GIÀ IN ALTRI DECK">
              {deck.shared.map((item) => (
                <Text key={item.name} style={type.body}>
                  <Text style={styles.strong}>{item.name}</Text>: {item.needed === 1 ? 'ne serve 1' : `ne servono ${item.needed}`} qui, ne hai {item.owned}, {item.uses.map((use) => `${use.copies} in «${use.name}»`).join(', ')}
                </Text>
              ))}
            </Block>
          )}

          {stats && (stats.curve.length > 0 || stats.kinds.length > 0) && (
            <Block title="STATISTICHE">
              {stats.curve.length > 0 && (
                <>
                  <Text style={styles.subtitle}>{stats.curveLabel}{stats.average !== null ? ` · media ${stats.average.toLocaleString('it-IT', { maximumFractionDigits: 1 })}` : ''}</Text>
                  <BarChart bars={stats.curve} color={game.color} />
                </>
              )}
              {stats.counter && <Text style={type.body}>Counter totale: <Text style={[styles.strong, { color: game.color }]}>+{stats.counter.total.toLocaleString('it-IT')}</Text> su {stats.counter.cards} {stats.counter.cards === 1 ? 'carta' : 'carte'}</Text>}
              {stats.kinds.length > 0 && <><Text style={styles.subtitle}>Tipi</Text><ShareBars bars={stats.kinds} color={game.color} /></>}
              {stats.colors.length > 0 && <><Text style={styles.subtitle}>{game.id === 'yugioh' ? 'Attributi' : game.id === 'lorcana' ? 'Inchiostri' : game.id === 'riftbound' ? 'Domini' : 'Colori'}</Text><ShareBars bars={stats.colors} color={game.color} /></>}
            </Block>
          )}

          {cards && <TestHand game={game} deck={cards} rows={deck.rows} />}

          <ImportExport
            game={game}
            canExport={deck.rows.length > 0}
            onShare={() => void shareList()}
            onShareYdk={game.id === 'yugioh' ? shareYdk : undefined}
            onImport={async (text) => {
              const parsed = parseDeckList(game.id, text);
              if (!parsed.lines.length) return { copies: 0, notFound: parsed.unread, offline: false };
              const result = await importDeckList(db, game.id, groupId, parsed.lines, providers[game.id]);
              await refresh();
              return { copies: result.copies, notFound: [...result.notFound, ...parsed.unread], offline: result.offline };
            }}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.block}>
      <SectionLabel>{title}</SectionLabel>
      <View style={styles.panel}>{children}</View>
    </View>
  );
}

/** Draws an opening hand and works out the odds of finding a card. */
function TestHand({ game, deck, rows }: { game: Game; deck: DeckCard[]; rows: LoadedDeck['rows'] }) {
  const pile = useMemo(() => drawPile(game.id, deck), [game.id, deck]);
  const size = pile.reduce((sum, card) => sum + card.copies, 0);
  const handSize = HAND_SIZE[game.id];
  const [order, setOrder] = useState<DeckCard[] | null>(null);
  const [drawn, setDrawn] = useState(0);
  const [copies, setCopies] = useState(4);
  const [seen, setSeen] = useState(handSize);
  // A deck that changed is shuffled again.
  const [shuffledFrom, setShuffledFrom] = useState(pile);
  if (shuffledFrom !== pile) { setShuffledFrom(pile); setOrder(null); }
  if (size < handSize) return null;
  const images = new Map(rows.map((row) => [row.card.id, row.card.imageUri]));
  const wantedCopies = Math.min(copies, size);
  const wantedSeen = Math.min(seen, size);
  const chance = chanceOfOne(size, wantedCopies, wantedSeen) * 100;
  return (
    <Block title="MANO DI PROVA">
      {order && (
        <View style={styles.hand}>
          {order.slice(0, drawn).map((card, index) => (
            <View key={index} style={styles.handCard}>
              <CardArt uri={images.get(card.id)} game={game} width={68} />
              <Text style={styles.handName} numberOfLines={1}>{card.name}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={styles.chips}>
        <Chip label={order ? 'Nuova mano' : `Pesca ${handSize} carte`} active color={game.color} onPress={() => { setOrder(shuffled(pile)); setDrawn(handSize); }} />
        {order && drawn < size && <Chip label="Pesca un’altra" active={false} onPress={() => setDrawn(drawn + 1)} />}
      </View>
      <Text style={styles.subtitle}>Probabilità di trovare una carta</Text>
      <Stepper label="Copie nel mazzo" value={wantedCopies} least={1} most={size} onChange={setCopies} />
      <Stepper label="Carte viste" value={wantedSeen} least={1} most={size} onChange={setSeen} />
      <Text style={type.body}>Almeno una su {size} carte: <Text style={[styles.strong, { color: game.color }]}>{chance.toLocaleString('it-IT', { maximumFractionDigits: 1 })}%</Text></Text>
    </Block>
  );
}

function Stepper({ label, value, least, most, onChange }: { label: string; value: number; least: number; most: number; onChange: (value: number) => void }) {
  return (
    <View style={styles.stepRow}>
      <Text style={styles.stepLabel}>{label}</Text>
      <Pressable onPress={() => onChange(Math.max(least, value - 1))} style={styles.stepButton} accessibilityLabel={`${label}: diminuisci`}><Text style={styles.stepText}>−</Text></Pressable>
      <Text style={styles.stepValue}>{value}</Text>
      <Pressable onPress={() => onChange(Math.min(most, value + 1))} style={styles.stepButton} accessibilityLabel={`${label}: aumenta`}><Text style={styles.stepText}>+</Text></Pressable>
    </View>
  );
}

function ImportExport({ game, canExport, onShare, onShareYdk, onImport }: {
  game: Game; canExport: boolean; onShare: () => void; onShareYdk?: () => void;
  onImport: (text: string) => Promise<{ copies: number; notFound: string[]; offline: boolean }>;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [notFound, setNotFound] = useState<string[]>([]);
  const run = async () => {
    setBusy(true);
    try {
      const done = await onImport(text);
      setNotFound(done.notFound);
      setResult((done.offline ? 'Alcune ricerche non sono riuscite: controlla la connessione e riprova con le righe qui sotto. ' : '') + (done.copies ? `${done.copies} ${done.copies === 1 ? 'copia importata' : 'copie importate'}.` : done.offline ? '' : 'Non ho trovato carte in questo testo.'));
      if (done.copies) { setText(''); setOpen(false); }
    } catch (error) {
      console.warn('Deck import failed', error);
      setResult('Importazione non riuscita. Controlla la connessione e riprova: le carte già importate non si raddoppiano.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Block title="LISTA">
      <View style={styles.chips}>
        {canExport && <Chip label="Condividi il deck" active={false} onPress={onShare} />}
        {canExport && onShareYdk && <Chip label="Formato YDK" active={false} onPress={onShareYdk} />}
        <Chip label="Importa una lista" active={open} color={game.color} onPress={() => { setOpen(!open); setResult(null); }} />
      </View>
      {open && (
        <>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            placeholder={game.id === 'yugioh' ? 'Incolla qui la lista, anche in formato YDK' : game.id === 'onepiece' ? '4xOP01-024\n4xOP01-016' : 'Incolla qui la lista, una carta per riga:\n4 Nome della carta'}
            placeholderTextColor={colors.muted}
            style={styles.input}
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="Lista da importare"
          />
          <Text style={type.caption}>Uso prima le carte che hai già; le altre entrano come carte da trovare.</Text>
          <Pressable onPress={() => void run()} disabled={busy || !text.trim()} style={({ pressed }) => [styles.button, { backgroundColor: game.color }, (busy || !text.trim() || pressed) && styles.pressed]} accessibilityRole="button">
            {busy ? <><ActivityIndicator color={colors.accentInk} /><Text style={styles.buttonText}>Cerco le carte… la prima volta può servire mezzo minuto</Text></> : <Text style={styles.buttonText}>Importa</Text>}
          </Pressable>
        </>
      )}
      {result && <Text style={type.body}>{result}</Text>}
      {result && notFound.length > 0 && <Text style={styles.problem}>Righe non trovate: {notFound.join(' · ')}</Text>}
    </Block>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 720, alignSelf: 'center' },
  block: { marginBottom: 20 },
  panel: { gap: 12, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  counts: { color: colors.text, fontSize: 15, fontWeight: '800' },
  good: { color: colors.success, fontSize: 14, fontWeight: '700' },
  problem: { color: colors.danger, fontSize: 14, lineHeight: 20 },
  numbers: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 10 },
  number: { color: colors.text, fontSize: 20, fontWeight: '900' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowCopy: { flex: 1, minWidth: 0 },
  rowName: { color: colors.text, fontSize: 14, fontWeight: '700' },
  rowSide: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  pressed: { opacity: 0.6 },
  strong: { color: colors.text, fontWeight: '800' },
  subtitle: { ...type.label, marginTop: 4 },
  hand: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  handCard: { width: 68 },
  handName: { color: colors.textSecondary, fontSize: 11, marginTop: 3 },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepLabel: { flex: 1, color: colors.textSecondary, fontSize: 14 },
  stepButton: { width: 44, height: 44, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 20, fontWeight: '700' },
  stepValue: { minWidth: 34, textAlign: 'center', color: colors.text, fontSize: 16, fontWeight: '800' },
  input: { minHeight: 130, maxHeight: 260, textAlignVertical: 'top', borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, padding: 12, color: colors.text, fontSize: 14 },
  button: { flexDirection: 'row', gap: 8, paddingHorizontal: 12, minHeight: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.accentInk, textAlign: 'center', flexShrink: 1, fontSize: 15, fontWeight: '900' },
});
