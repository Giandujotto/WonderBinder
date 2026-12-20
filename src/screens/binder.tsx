import { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Alert, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { BinderCard, getGame, listCards, removeCard, type Game } from '../db/cards';
import Storage from 'expo-sqlite/kv-store';
import { getCardTraderPrices, getCardTraderToken, type PriceMatch } from '../catalog/cardtrader';
import { getCardmarketPrices, type MarketPrice } from '../catalog/cardmarket';
import { normalizeText } from '../catalog/cache';
import { CardArt, Chip, IconButton, ScreenHeader } from '../components/ui';
import { colors, radius, type } from '../theme';

const MAGIC_COLORS = [
  { value: 'W', label: 'Bianco' }, { value: 'U', label: 'Blu' }, { value: 'B', label: 'Nero' },
  { value: 'R', label: 'Rosso' }, { value: 'G', label: 'Verde' },
];

/** One Piece colours, as the catalog names them. */
const ONEPIECE_COLORS: Record<string, string> = {
  Red: 'Rosso', Green: 'Verde', Blue: 'Blu', Purple: 'Viola', Black: 'Nero', Yellow: 'Giallo',
};

const typesOf = (card: BinderCard) => card.typeLine?.split(/[—·/]/)[0].trim().split(/\s+/).filter(Boolean) ?? [];
/** One Piece families ("Straw Hat Crew", "Supernovas"): the part of the type line after "·". */
const familiesOf = (card: BinderCard) => card.game === 'onepiece'
  ? card.typeLine?.split('·').slice(1).join('·').split('/').map((value) => value.trim()).filter(Boolean) ?? []
  : [];

type PriceSource = 'cardmarket' | 'cardtrader';
const PRICE_SOURCE_KEY = 'settings:priceSource';

/** The price shown for a card, from the chosen source. */
type ShownPrice = { price: number | null; approximate: boolean; note: string };

function shownPrice(source: PriceSource, card: BinderCard, cardmarket: Record<number, MarketPrice> | null, cardtrader: Record<number, PriceMatch | null> | null): ShownPrice | undefined {
  if (source === 'cardtrader') {
    if (!cardtrader) return undefined;
    const match = cardtrader[card.id];
    return match ? { price: match.price, approximate: !match.exact, note: match.differences.join(' · ') } : { price: null, approximate: false, note: '' };
  }
  if (!cardmarket) return undefined;
  const market = cardmarket[card.id];
  return { price: market?.price ?? null, approximate: Boolean(market?.note), note: market?.note ?? '' };
}

export default function BinderScreen() {
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ game?: string }>();
  const game = getGame(params.game);
  const { width } = useWindowDimensions();
  const [cards, setCards] = useState<BinderCard[]>([]);
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showFilters, setShowFilters] = useState(false);
  const [rarity, setRarity] = useState('all');
  const [expansion, setExpansion] = useState('all');
  const [color, setColor] = useState('all');
  const [cardType, setCardType] = useState('all');
  const [family, setFamily] = useState('all');
  const [prices, setPrices] = useState<Record<number, PriceMatch | null> | null>(null);
  const [marketPrices, setMarketPrices] = useState<Record<number, MarketPrice> | null>(null);
  const [hasCardTrader, setHasCardTrader] = useState(false);
  const [priceSource, setPriceSource] = useState<PriceSource>('cardmarket');

  useEffect(() => {
    void Storage.getItem(PRICE_SOURCE_KEY).then((value) => { if (value === 'cardtrader') setPriceSource('cardtrader'); }).catch(() => undefined);
  }, []);
  const choosePriceSource = (source: PriceSource) => {
    setPriceSource(source);
    void Storage.setItem(PRICE_SOURCE_KEY, source).catch(() => undefined);
  };

  const contentWidth = Math.min(width, 720) - 40;
  const columns = contentWidth >= 560 ? 5 : contentWidth >= 380 ? 4 : 3;
  const gap = 10;
  const tileWidth = Math.floor((contentWidth - gap * (columns - 1)) / columns);

  const refresh = useCallback(async () => {
    const all = await listCards(db);
    setCards(all.filter((card) => card.game === game.id));
  }, [db, game.id]);

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  const facets = useMemo(() => ({
    rarities: [...new Set(cards.map((card) => card.rarity).filter((v): v is string => Boolean(v)))].sort(),
    expansions: [...new Set(cards.map((card) => card.setName).filter((v): v is string => Boolean(v)))].sort(),
    types: [...new Set(cards.flatMap(typesOf))].sort(),
    colors: [...new Set(cards.flatMap((card) => card.colors ?? []))].sort(),
    families: [...new Set(cards.flatMap(familiesOf))].sort(),
  }), [cards]);

  const colorOptions = game.id === 'magic'
    ? MAGIC_COLORS
    : game.id === 'onepiece' ? facets.colors.map((value) => ({ value, label: ONEPIECE_COLORS[value] ?? value })) : [];

  const activeFilters = [rarity, expansion, color, cardType, family].filter((value) => value !== 'all').length;

  const filtered = useMemo(() => {
    const q = normalizeText(query);
    return cards.filter((card) => {
      const haystack = [card.name, card.nameEn, card.nameIt, card.setName, card.collectorNumber].map(normalizeText).join('\n');
      return (!q || haystack.includes(q))
        && (rarity === 'all' || card.rarity === rarity)
        && (expansion === 'all' || card.setName === expansion)
        && (color === 'all' || card.colors?.includes(color))
        && (cardType === 'all' || typesOf(card).includes(cardType))
        && (family === 'all' || familiesOf(card).includes(family));
    });
  }, [cards, query, rarity, expansion, color, cardType, family]);

  // Prices only when a CardTrader token is configured, and only when the set of cards changes.
  const priceKey = cards.map((card) => `${card.id}:${card.setName}:${card.collectorNumber}:${card.language}:${card.condition}:${card.foil}`).join('|');
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!cards.length) {
        if (active) { setPrices(null); setMarketPrices(null); }
        return;
      }
      void getCardmarketPrices(cards).then((found) => { if (active) setMarketPrices(found); }).catch(() => undefined);
      const token = await getCardTraderToken().catch(() => null);
      if (active) setHasCardTrader(Boolean(token));
      if (!token) {
        if (active) setPrices(null);
        return;
      }
      const found = await getCardTraderPrices(cards).catch(() => null);
      if (active) setPrices(found);
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priceKey captures the relevant card fields.
  }, [priceKey]);

  const totalCopies = cards.reduce((sum, card) => sum + card.quantity, 0);
  const source: PriceSource = priceSource === 'cardtrader' && hasCardTrader ? 'cardtrader' : 'cardmarket';
  const priceOf = (card: BinderCard) => shownPrice(source, card, marketPrices, prices);
  const loadedPrices = source === 'cardtrader' ? prices : marketPrices;
  // No total when no card has a price (e.g. One Piece on Cardmarket).
  const totalValue = loadedPrices && cards.some((card) => priceOf(card)?.price != null)
    ? cards.reduce((sum, card) => sum + (priceOf(card)?.price ?? 0) * card.quantity, 0)
    : null;
  const missingPrices = loadedPrices ? cards.filter((card) => priceOf(card)?.price === null).length : 0;
  const approximatePrices = loadedPrices ? cards.some((card) => priceOf(card)?.approximate) : false;
  const sourceLabel = source === 'cardtrader' ? 'CardTrader' : 'Cardmarket';

  const resetFilters = () => { setRarity('all'); setExpansion('all'); setColor('all'); setCardType('all'); setFamily('all'); };

  const openCard = (card: BinderCard) => router.push({ pathname: '/add-card', params: { game: game.id, cardId: String(card.id) } });
  const confirmRemove = (card: BinderCard) => {
    Alert.alert('Rimuovere la carta?', `“${card.name}” verrà tolta dal raccoglitore.`, [
      { text: 'Annulla', style: 'cancel' },
      { text: 'Rimuovi', style: 'destructive', onPress: async () => { await removeCard(db, card.id); await refresh(); } },
    ]);
  };

  const header = (
    <View>
      <ScreenHeader
        eyebrow="RACCOGLITORE"
        title={game.label}
        right={<IconButton label="◎" tint={game.color} accessibilityLabel="Fotografa una carta" onPress={() => router.push({ pathname: '/camera', params: { game: game.id } })} />}
      />

      <View style={[styles.summary, { backgroundColor: game.surface, borderColor: game.border }]}>
        <View style={styles.summaryStats}>
          <View style={styles.summaryStat}>
            <Text style={[styles.summaryValue, { color: game.color }]}>{totalCopies}</Text>
            <Text style={type.caption}>{totalCopies === 1 ? 'carta' : 'carte'}</Text>
          </View>
          <View style={styles.summaryStat}>
            <Text style={styles.summaryValue}>{cards.length}</Text>
            <Text style={type.caption}>diverse</Text>
          </View>
          {totalValue !== null && (
            <View style={styles.summaryStatWide}>
              <Text style={styles.summaryValue} numberOfLines={1}>{`${approximatePrices ? '≈ ' : ''}€${totalValue.toFixed(2)}`}</Text>
              <Text style={type.caption} numberOfLines={2}>
                {sourceLabel}{missingPrices ? ` · ${missingPrices} senza prezzo` : ''}
              </Text>
            </View>
          )}
        </View>
        {hasCardTrader && cards.length > 0 && (
          <View style={styles.sourceRow}>
            <Text style={type.caption}>Prezzi da</Text>
            <Chip label="Cardmarket" active={source === 'cardmarket'} color={game.color} onPress={() => choosePriceSource('cardmarket')} />
            <Chip label="CardTrader" active={source === 'cardtrader'} color={game.color} onPress={() => choosePriceSource('cardtrader')} />
          </View>
        )}
        <Pressable
          style={({ pressed }) => [styles.addButton, { backgroundColor: game.color }, pressed && styles.pressed]}
          onPress={() => router.push({ pathname: '/add-card', params: { game: game.id } })}
          accessibilityRole="button"
        >
          <Text style={styles.addButtonText}>＋ Aggiungi carta</Text>
        </Pressable>
      </View>

      {cards.length > 0 && (
        <>
          <View style={styles.toolbar}>
            <View style={styles.searchBox}>
              <Text style={styles.searchIcon}>⌕</Text>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Cerca nome, set o numero"
                placeholderTextColor={colors.muted}
                style={styles.searchInput}
                returnKeyType="search"
                accessibilityLabel="Cerca nel raccoglitore"
              />
              {query ? <Pressable onPress={() => setQuery('')} hitSlop={8}><Text style={styles.clear}>×</Text></Pressable> : null}
            </View>
            <IconButton label={viewMode === 'grid' ? '☰' : '▦'} accessibilityLabel={viewMode === 'grid' ? 'Vista elenco' : 'Vista griglia'} onPress={() => setViewMode(viewMode === 'grid' ? 'list' : 'grid')} />
          </View>

          <View style={styles.filterBar}>
            <Chip label={activeFilters ? `Filtri · ${activeFilters}` : 'Filtri'} active={showFilters || activeFilters > 0} color={game.color} onPress={() => setShowFilters(!showFilters)} />
            {activeFilters > 0 && <Chip label="Azzera" active={false} onPress={resetFilters} />}
            <Text style={styles.resultCount}>{filtered.length} {filtered.length === 1 ? 'risultato' : 'risultati'}</Text>
          </View>

          {showFilters && (
            <View style={styles.filters}>
              <FilterRow label="Rarità" value={rarity} onChange={setRarity} options={facets.rarities.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="Set" value={expansion} onChange={setExpansion} options={facets.expansions.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="Colore" value={color} onChange={setColor} options={colorOptions} color={game.color} />
              <FilterRow label="Tipo" value={cardType} onChange={setCardType} options={facets.types.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="Famiglia" value={family} onChange={setFamily} options={facets.families.map((v) => ({ value: v, label: v }))} color={game.color} />
            </View>
          )}
        </>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <FlatList
        data={filtered}
        key={`${viewMode}-${columns}`}
        numColumns={viewMode === 'grid' ? columns : 1}
        columnWrapperStyle={viewMode === 'grid' ? { gap } : undefined}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        renderItem={({ item }) => viewMode === 'grid'
          ? <GridCard card={item} game={game} width={tileWidth} price={priceOf(item)} onPress={() => openCard(item)} onLongPress={() => confirmRemove(item)} />
          : <ListCard card={item} game={game} price={priceOf(item)} onPress={() => openCard(item)} onLongPress={() => confirmRemove(item)} />}
        ListEmptyComponent={cards.length === 0 ? <EmptyBinder game={game} /> : (
          <View style={styles.noResults}>
            <Text style={type.heading}>Nessun risultato</Text>
            <Text style={[type.body, styles.centerText]}>Prova un altro nome o togli qualche filtro.</Text>
            {activeFilters > 0 && <Chip label="Azzera filtri" active={false} onPress={resetFilters} />}
          </View>
        )}
        ListFooterComponent={filtered.length > 0 ? <Text style={styles.footerHint}>Tocca una carta per modificarla · tienila premuta per rimuoverla</Text> : undefined}
      />
    </SafeAreaView>
  );
}

function FilterRow({ label, value, onChange, options, color }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; color: string }) {
  if (!options.length) return null;
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterOptions}>
        {[{ value: 'all', label: 'Tutti' }, ...options].map((option) => (
          <Chip key={option.value} label={option.label} active={value === option.value} color={color} onPress={() => onChange(option.value)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** "€ 1.20" for an exact match, "≈ € 1.20" when the price refers to a slightly different copy. */
function priceText(match: ShownPrice | undefined) {
  if (match === undefined) return null;
  if (match.price === null) return '€ —';
  return `${match.approximate ? '≈ ' : ''}€ ${match.price.toFixed(2)}`;
}

function GridCard({ card, game, width, price, onPress, onLongPress }: { card: BinderCard; game: Game; width: number; price: ShownPrice | undefined; onPress: () => void; onLongPress: () => void }) {
  const priceLabel = priceText(price);
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={({ pressed }) => [styles.gridCard, { width }, pressed && styles.pressed]} accessibilityLabel={`${card.name}, ${card.quantity} copie`}>
      <View>
        <CardArt uri={card.imageUri} game={game} width={width} />
        {card.quantity > 1 && <View style={styles.qtyBadge}><Text style={styles.qtyText}>×{card.quantity}</Text></View>}
      </View>
      <Text style={styles.gridName} numberOfLines={1}>{card.name}</Text>
      <Text style={styles.gridMeta} numberOfLines={1}>{priceLabel ?? card.collectorNumber ?? card.setName ?? ' '}</Text>
    </Pressable>
  );
}

function ListCard({ card, game, price, onPress, onLongPress }: { card: BinderCard; game: Game; price: ShownPrice | undefined; onPress: () => void; onLongPress: () => void }) {
  const priceLabel = priceText(price);
  const altName = card.nameEn && card.nameEn !== card.name ? card.nameEn : null;
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={450} style={({ pressed }) => [styles.listCard, pressed && styles.pressed]}>
      <CardArt uri={card.imageUri} game={game} width={54} />
      <View style={styles.listCopy}>
        <Text style={styles.listName} numberOfLines={1}>{card.name}</Text>
        {altName ? <Text style={styles.listAlt} numberOfLines={1}>{altName}</Text> : null}
        <Text style={styles.listMeta} numberOfLines={1}>
          {[card.setName ?? 'Set non indicato', card.collectorNumber, card.language?.toUpperCase()].filter(Boolean).join(' · ')}
        </Text>
        <Text style={styles.listMeta} numberOfLines={1}>{[card.rarity, card.condition, card.foil ? 'Foil' : null].filter(Boolean).join(' · ')}</Text>
      </View>
      <View style={styles.listSide}>
        <Text style={[styles.listQty, { color: game.color }]}>×{card.quantity}</Text>
        {priceLabel ? <Text style={styles.listPrice}>{priceLabel}</Text> : null}
        {price?.note ? <Text style={styles.listPriceNote} numberOfLines={2}>{price.note}</Text> : null}
      </View>
    </Pressable>
  );
}

function EmptyBinder({ game }: { game: Game }) {
  return (
    <View style={styles.empty}>
      <CardArt uri={null} game={game} width={110} style={styles.emptyArt} />
      <Text style={[type.heading, styles.centerText]}>Il raccoglitore {game.label} è vuoto</Text>
      <Text style={[type.body, styles.centerText]}>Cerca una carta per nome, in italiano o in inglese, oppure scattale una foto.</Text>
      <Pressable style={({ pressed }) => [styles.emptyButton, { backgroundColor: game.color }, pressed && styles.pressed]} onPress={() => router.push({ pathname: '/add-card', params: { game: game.id } })}>
        <Text style={styles.addButtonText}>＋ Aggiungi la prima carta</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  listContent: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 720, alignSelf: 'center' },
  pressed: { opacity: 0.75 },
  summary: { gap: 14, padding: 16, borderRadius: radius.lg, borderWidth: 1, marginBottom: 18 },
  summaryStats: { flexDirection: 'row', alignItems: 'flex-start', gap: 22 },
  summaryStat: { minWidth: 44 },
  summaryStatWide: { flex: 1, minWidth: 0 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  summaryValue: { color: colors.text, fontSize: 22, fontWeight: '900' },
  addButton: { minHeight: 46, paddingHorizontal: 16, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  addButtonText: { color: colors.accentInk, fontSize: 15, fontWeight: '900' },
  toolbar: { flexDirection: 'row', gap: 10, marginBottom: 12 },
  searchBox: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12 },
  searchIcon: { color: colors.textSecondary, fontSize: 20, marginTop: -3 },
  searchInput: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 10 },
  clear: { color: colors.textSecondary, fontSize: 22 },
  filterBar: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 },
  resultCount: { ...type.caption, marginLeft: 'auto' },
  filters: { gap: 12, marginBottom: 18, padding: 14, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  filterRow: { gap: 8 },
  filterLabel: { ...type.label },
  filterOptions: { gap: 8 },
  gridCard: { marginBottom: 16 },
  qtyBadge: { position: 'absolute', right: 5, bottom: 5, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: '#000000B0' },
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
  noResults: { alignItems: 'center', gap: 10, paddingTop: 30 },
  centerText: { textAlign: 'center' },
  footerHint: { ...type.caption, textAlign: 'center', marginTop: 8 },
});
