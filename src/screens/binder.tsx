import { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackHandler, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { BinderCard, getGame, listCards, removeCard, removeCards, setCardImage, setCardQuantity, type Game } from '../db/cards';
import Storage from 'expo-sqlite/kv-store';
import { getCardTraderPrices, getCardTraderToken, type PriceMatch } from '../catalog/cardtrader';
import { getCardmarketPrices, type MarketPrice } from '../catalog/cardmarket';
import { normalizeText } from '../catalog/cache';
import { CardArt, Chip, IconButton, ScreenHeader } from '../components/ui';
import { Dropdown } from '../components/Dropdown';
import { GroupCardPicker } from '../components/GroupCardPicker';
import { AddToGroupPanel, GroupBar, groupLabel, SectionBar } from '../components/Groups';
import {
  addCardsToGroup, createGroup, createSection, deleteGroup, deleteSection, listGroupContents, listGroups, listSections, MAIN_SECTION,
  removeCardsFromGroup, renameGroup, renameSection, setGroupQuantity, type CardGroup, type GroupSection, type GroupSections,
} from '../db/groups';
import { typesOf } from '../catalog/cardTypes';
import { confirmAction } from '../dialogs';
import { colors, radius, type } from '../theme';

const MAGIC_COLORS = [
  { value: 'W', label: 'Bianco' }, { value: 'U', label: 'Blu' }, { value: 'B', label: 'Nero' },
  { value: 'R', label: 'Rosso' }, { value: 'G', label: 'Verde' },
];

/** One Piece colours, as the catalog names them. */
const ONEPIECE_COLORS: Record<string, string> = {
  Red: 'Rosso', Green: 'Verde', Blue: 'Blu', Purple: 'Viola', Black: 'Nero', Yellow: 'Giallo',
};

const SUBTYPE_LABEL: Record<string, string> = { magic: 'Sottotipo', onepiece: 'Famiglia', yugioh: 'Tipo mostro', pokemon: 'Stadio' };

type PriceSource = 'cardmarket' | 'cardtrader';

type SortMode = 'recent' | 'name' | 'price' | 'set' | 'number';
const SORT_KEY = 'settings:binderSort';
const SORTS: { id: SortMode; label: string }[] = [
  { id: 'recent', label: 'Recenti' },
  { id: 'name', label: 'Nome' },
  { id: 'price', label: 'Prezzo' },
  { id: 'set', label: 'Set' },
  { id: 'number', label: 'Numero' },
];
const naturalCompare = (a: string | null | undefined, b: string | null | undefined) => {
  if (!a) return b ? 1 : 0; // empty values last
  if (!b) return -1;
  return a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });
};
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
  const [allCards, setAllCards] = useState<BinderCard[]>([]);
  const [groups, setGroups] = useState<CardGroup[]>([]);
  const [groupContents, setGroupContents] = useState<Map<number, GroupSections>>(() => new Map());
  const [sections, setSections] = useState<GroupSection[]>([]);
  const [activeSectionId, setActiveSectionId] = useState(MAIN_SECTION);
  const [activeGroupId, setActiveGroupId] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [showAddTo, setShowAddTo] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showFilters, setShowFilters] = useState(false);
  const [rarity, setRarity] = useState('all');
  const [expansion, setExpansion] = useState('all');
  const [color, setColor] = useState('all');
  const [cardType, setCardType] = useState('all');
  const [family, setFamily] = useState('all');
  const [openFilter, setOpenFilter] = useState<'set' | 'type' | 'subtype' | null>(null);
  const [prices, setPrices] = useState<Record<number, PriceMatch | null> | null>(null);
  const [marketPrices, setMarketPrices] = useState<Record<number, MarketPrice> | null>(null);
  const [hasCardTrader, setHasCardTrader] = useState(false);
  const [priceSource, setPriceSource] = useState<PriceSource>('cardmarket');
  const [sort, setSort] = useState<SortMode>('recent');
  const [showSort, setShowSort] = useState(false);
  /** Cards chosen with a long press; while not empty, a tap selects instead of opening. */
  const [selection, setSelection] = useState<Set<number>>(() => new Set());
  const selecting = selection.size > 0;

  useEffect(() => {
    void Storage.getItem(PRICE_SOURCE_KEY).then((value) => { if (value === 'cardtrader') setPriceSource('cardtrader'); }).catch(() => undefined);
    void Storage.getItem(SORT_KEY).then((value) => { if (SORTS.some((option) => option.id === value)) setSort(value as SortMode); }).catch(() => undefined);
  }, []);
  const chooseSort = (mode: SortMode) => {
    setSort(mode);
    void Storage.setItem(SORT_KEY, mode).catch(() => undefined);
  };
  const choosePriceSource = (source: PriceSource) => {
    setPriceSource(source);
    void Storage.setItem(PRICE_SOURCE_KEY, source).catch(() => undefined);
  };

  const contentWidth = Math.min(width, 720) - 40;
  const columns = contentWidth >= 560 ? 5 : contentWidth >= 380 ? 4 : 3;
  const gap = 10;
  const tileWidth = Math.floor((contentWidth - gap * (columns - 1)) / columns);

  const refresh = useCallback(async () => {
    const [found, foundGroups, contents, foundSections] = await Promise.all([
      listCards(db, game.id), listGroups(db, game.id), listGroupContents(db, game.id), listSections(db, game.id),
    ]);
    setAllCards(found);
    setGroups(foundGroups);
    setGroupContents(contents);
    setSections(foundSections);
  }, [db, game.id]);

  const activeGroup = groups.find((group) => group.id === activeGroupId) ?? null;
  const inGroup = activeGroup !== null;
  const groupSections = useMemo(() => sections.filter((section) => section.groupId === activeGroupId), [sections, activeGroupId]);
  const activeSection = groupSections.find((section) => section.id === activeSectionId) ?? null;
  const sectionName = activeSection?.name ?? 'Principale';
  /** Copies in each section of the open collection, for the section chips. */
  const sectionCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const [id, contents] of groupContents.get(activeGroupId ?? -1) ?? []) counts.set(id, [...contents.values()].reduce((sum, value) => sum + value, 0));
    return counts;
  }, [groupContents, activeGroupId]);
  /**
   * The cards on screen: the whole binder, or the cards of the open section of a collection with the
   * copies it holds (`owned` keeps the copies in the binder, to show what is missing).
   */
  const cards = useMemo<ShownCard[]>(() => {
    if (!activeGroup) return allCards;
    const contents = groupContents.get(activeGroup.id)?.get(activeSectionId);
    if (!contents) return [];
    return allCards
      .filter((card) => contents.has(card.id))
      .map((card) => ({ ...card, quantity: contents.get(card.id) ?? 1, owned: card.quantity }));
  }, [allCards, activeGroup, groupContents, activeSectionId]);
  const missingCopies = inGroup ? cards.reduce((sum, card) => sum + Math.max(0, card.quantity - (card.owned ?? card.quantity)), 0) : 0;

  const showNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice((current) => (current === text ? null : current)), 3500);
  };
  const createNewGroup = async (value: { name: string }) => {
    const id = await createGroup(db, game.id, value.name);
    await refresh();
    return id;
  };
  /** Copies already in the open deck or group: the starting point of the picker. */
  const activeContents = useMemo(
    () => new Map(activeGroupId === null ? [] : groupContents.get(activeGroupId)?.get(activeSectionId) ?? []),
    [activeGroupId, activeSectionId, groupContents],
  );
  const savePicked = async (changes: { id: number; quantity: number }[]) => {
    if (!activeGroupId) return;
    for (const change of changes) await setGroupQuantity(db, activeGroupId, change.id, change.quantity, activeSectionId);
    setPicking(false);
    await refresh();
    showNotice(`«${sectionName}» aggiornata`);
  };
  const addSelectionTo = async (groupId: number, name: string) => {
    const chosen = allCards.filter((card) => selection.has(card.id));
    await addCardsToGroup(db, groupId, chosen.map((card) => ({ id: card.id, quantity: card.quantity })));
    setShowAddTo(false);
    setSelection(new Set());
    await refresh();
    showNotice(`${chosen.length} ${chosen.length === 1 ? 'carta aggiunta' : 'carte aggiunte'} a «${name}»`);
  };

  useFocusEffect(useCallback(() => { void refresh(); }, [refresh]));

  // Types and search text worked out once per card, not at every keystroke or filter change.
  const details = useMemo(() => new Map(cards.map((card) => [card.id, {
    ...typesOf(card),
    haystack: [card.name, card.nameEn, card.nameIt, card.setName, card.collectorNumber].map(normalizeText).join('\n'),
  }])), [cards]);
  const detailsOf = useCallback((card: BinderCard) => details.get(card.id) ?? { types: [], subtypes: [], haystack: '' }, [details]);

  const facets = useMemo(() => {
    const counts = { set: new Map<string, number>(), type: new Map<string, number>(), subtype: new Map<string, number>() };
    const add = (map: Map<string, number>, value: string) => map.set(value, (map.get(value) ?? 0) + 1);
    for (const card of cards) {
      if (card.setName) add(counts.set, card.setName);
      detailsOf(card).types.forEach((value) => add(counts.type, value));
      detailsOf(card).subtypes.forEach((value) => add(counts.subtype, value));
    }
    const sorted = (map: Map<string, number>) => [...map.keys()].sort((a, b) => a.localeCompare(b));
    return {
      counts,
      rarities: [...new Set(cards.map((card) => card.rarity).filter((v): v is string => Boolean(v)))].sort(),
      expansions: sorted(counts.set),
      types: sorted(counts.type),
      colors: [...new Set(cards.flatMap((card) => card.colors ?? []))].sort(),
      families: sorted(counts.subtype),
    };
  }, [cards, detailsOf]);

  // With a type chosen, only its subtypes (e.g. creature types for "Creatura").
  const subtypes = useMemo(() => cardType === 'all'
    ? facets.families
    : [...new Set(cards.filter((card) => detailsOf(card).types.includes(cardType)).flatMap((card) => detailsOf(card).subtypes))].sort((a, b) => a.localeCompare(b)),
  [cards, cardType, facets.families, detailsOf]);

  const colorOptions = game.id === 'magic'
    ? MAGIC_COLORS
    : game.id === 'onepiece' ? facets.colors.map((value) => ({ value, label: ONEPIECE_COLORS[value] ?? value })) : [];

  const activeFilters = [rarity, expansion, color, cardType, family].filter((value) => value !== 'all').length;

  const filtered = useMemo(() => {
    const q = normalizeText(query);
    return cards.filter((card) => {
      const info = detailsOf(card);
      return (!q || info.haystack.includes(q))
        && (rarity === 'all' || card.rarity === rarity)
        && (expansion === 'all' || card.setName === expansion)
        && (color === 'all' || card.colors?.includes(color))
        && (cardType === 'all' || info.types.includes(cardType))
        && (family === 'all' || info.subtypes.includes(family));
    });
  }, [cards, query, rarity, expansion, color, cardType, family, detailsOf]);

  // Prices only when a CardTrader token is configured, and only when the set of cards changes.
  const priceKey = allCards.map((card) => `${card.id}:${card.externalId}:${card.setName}:${card.collectorNumber}:${card.language}:${card.condition}:${card.foil}`).join('|');
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!allCards.length) {
        if (active) { setPrices(null); setMarketPrices(null); }
        return;
      }
      void getCardmarketPrices(allCards).then((found) => { if (active) setMarketPrices(found); }).catch(() => undefined);
      const token = await getCardTraderToken().catch(() => null);
      if (active) setHasCardTrader(Boolean(token));
      if (!token) {
        if (active) setPrices(null);
        return;
      }
      const found = await getCardTraderPrices(allCards).catch(() => null);
      if (!active) return;
      setPrices(found?.prices ?? null);
      // Yu-Gi-Oh!: CardTrader's picture of the exact version (alternate artworks) replaces the usual one.
      const changed = Object.entries(found?.images ?? {})
        .map(([id, uri]) => ({ id: Number(id), uri }))
        .filter(({ id, uri }) => allCards.find((card) => card.id === id)?.imageUri !== uri);
      if (!changed.length) return;
      for (const { id, uri } of changed) await setCardImage(db, id, uri);
      if (active) setAllCards((current) => current.map((card) => ({ ...card, imageUri: changed.find((item) => item.id === card.id)?.uri ?? card.imageUri })));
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

  const sorted = (() => {
    if (sort === 'recent') return filtered;
    const list = [...filtered];
    if (sort === 'name') list.sort((a, b) => naturalCompare(a.name, b.name));
    if (sort === 'number') list.sort((a, b) => naturalCompare(a.collectorNumber, b.collectorNumber) || naturalCompare(a.name, b.name));
    if (sort === 'set') list.sort((a, b) => naturalCompare(a.setName, b.setName) || naturalCompare(a.collectorNumber, b.collectorNumber));
    if (sort === 'price') {
      // Highest first; cards without a price at the end.
      list.sort((a, b) => (priceOf(b)?.price ?? -1) - (priceOf(a)?.price ?? -1) || naturalCompare(a.name, b.name));
    }
    return list;
  })();

  const resetFilters = () => { setRarity('all'); setExpansion('all'); setColor('all'); setCardType('all'); setFamily('all'); setOpenFilter(null); };

  const toggleSelected = (card: BinderCard) => setSelection((current) => {
    const next = new Set(current);
    if (next.has(card.id)) next.delete(card.id);
    else next.add(card.id);
    return next;
  });
  const clearSelection = () => setSelection(new Set());
  // Android back closes the selection before leaving the binder.
  useEffect(() => {
    if (!selecting) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setSelection(new Set());
      return true;
    });
    return () => subscription.remove();
  }, [selecting]);
  const openCard = (card: BinderCard) => {
    if (selecting) toggleSelected(card);
    else router.push({ pathname: '/add-card', params: { game: game.id, cardId: String(card.id) } });
  };
  const confirmRemove = (card: BinderCard) => {
    if (activeGroup) {
      // Out of the deck or group only: the card stays in the binder.
      void setGroupQuantity(db, activeGroup.id, card.id, 0, activeSectionId).then(refresh);
      return;
    }
    confirmAction('Rimuovere la carta?', `“${card.name}” verrà tolta dal raccoglitore.`, 'Rimuovi', async () => {
      await removeCard(db, card.id);
      await refresh();
    });
  };
  const changeQuantity = async (card: BinderCard, delta: number) => {
    if (card.quantity + delta <= 0) {
      confirmRemove(card);
      return;
    }
    // Shown at once; the database follows.
    if (activeGroup) {
      const groupId = activeGroup.id;
      const sectionId = activeSectionId;
      setGroupContents((current) => {
        const next = new Map(current);
        const groupSectionsNow = new Map(next.get(groupId));
        groupSectionsNow.set(sectionId, new Map(groupSectionsNow.get(sectionId)).set(card.id, card.quantity + delta));
        next.set(groupId, groupSectionsNow);
        return next;
      });
      await setGroupQuantity(db, groupId, card.id, card.quantity + delta, sectionId);
      return;
    }
    setAllCards((current) => current.map((item) => (item.id === card.id ? { ...item, quantity: item.quantity + delta } : item)));
    await setCardQuantity(db, card.id, card.quantity + delta);
  };
  const removeSelected = () => {
    const ids = [...selection];
    if (activeGroup) {
      void removeCardsFromGroup(db, activeGroup.id, ids, activeSectionId).then(() => { clearSelection(); return refresh(); });
      return;
    }
    const copies = cards.filter((card) => selection.has(card.id)).reduce((sum, card) => sum + card.quantity, 0);
    confirmAction(
      `Rimuovere ${ids.length} ${ids.length === 1 ? 'carta' : 'carte'}?`,
      `Verranno tolte dal raccoglitore ${copies} ${copies === 1 ? 'copia' : 'copie'} in tutto.`,
      'Rimuovi',
      async () => { await removeCards(db, ids); clearSelection(); await refresh(); },
    );
  };

  const header = (
    <View>
      <ScreenHeader
        eyebrow="RACCOGLITORE"
        title={game.label}
        right={<IconButton label="◎" tint={game.color} accessibilityLabel="Fotografa una carta" onPress={() => router.push({ pathname: '/camera', params: { game: game.id } })} />}
      />

      {allCards.length > 0 && !selecting && (
        <GroupBar
          groups={groups}
          activeId={activeGroup?.id ?? null}
          color={game.color}
          onSelect={(id) => { setActiveGroupId(id); setActiveSectionId(MAIN_SECTION); clearSelection(); }}
          onCreate={async (value) => { setActiveGroupId(await createNewGroup(value)); setActiveSectionId(MAIN_SECTION); }}
          onUpdate={async (id, value) => { await renameGroup(db, id, value.name); await refresh(); }}
          onDelete={async (id) => { await deleteGroup(db, id); setActiveGroupId(null); await refresh(); }}
        />
      )}
      {activeGroup && !selecting && (
        <SectionBar
          sections={groupSections}
          activeId={activeSectionId}
          mainId={MAIN_SECTION}
          counts={sectionCounts}
          color={game.color}
          onSelect={(id) => { setActiveSectionId(id); clearSelection(); }}
          onCreate={async (name) => { const id = await createSection(db, activeGroup.id, name); await refresh(); setActiveSectionId(id); }}
          onRename={async (id, name) => { await renameSection(db, id, name); await refresh(); }}
          onDelete={async (id) => { await deleteSection(db, id); setActiveSectionId(MAIN_SECTION); await refresh(); }}
        />
      )}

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
          {inGroup && (
            <View style={styles.summaryStat}>
              <Text style={[styles.summaryValue, missingCopies > 0 && { color: colors.danger }]}>{missingCopies}</Text>
              <Text style={type.caption}>{missingCopies === 1 ? 'mancante' : 'mancanti'}</Text>
            </View>
          )}
          {totalValue !== null && (
            <View style={styles.summaryStatWide}>
              <Text style={styles.summaryValue} numberOfLines={1}>{`${approximatePrices ? '≈ ' : ''}€${totalValue.toFixed(2)}`}</Text>
              <Text style={type.caption} numberOfLines={2}>
                {sourceLabel}{missingPrices ? ` · ${missingPrices} senza prezzo` : ''}
              </Text>
            </View>
          )}
        </View>
        {hasCardTrader && allCards.length > 0 && (
          <View style={styles.sourceRow}>
            <Text style={type.caption}>Prezzi da</Text>
            <Chip label="Cardmarket" active={source === 'cardmarket'} color={game.color} onPress={() => choosePriceSource('cardmarket')} />
            <Chip label="CardTrader" active={source === 'cardtrader'} color={game.color} onPress={() => choosePriceSource('cardtrader')} />
          </View>
        )}
        <Pressable
          style={({ pressed }) => [styles.addButton, { backgroundColor: game.color }, pressed && styles.pressed]}
          // In a deck or group the cards come from the collection, not from the catalog.
          onPress={() => (activeGroup ? setPicking(true) : router.push({ pathname: '/add-card', params: { game: game.id } }))}
          accessibilityRole="button"
        >
          <Text style={styles.addButtonText}>{activeGroup ? `＋ Scegli dalla collezione` : '＋ Aggiungi carta'}</Text>
        </Pressable>
      </View>

      {notice && <Text style={[styles.notice, { borderColor: game.color }]}>{notice}</Text>}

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

          {selecting ? (
            <View style={[styles.selectionBar, { borderColor: game.color }]}>
              <View style={styles.selectionTop}>
                <Text style={styles.selectionCount} numberOfLines={1}>{selection.size} {selection.size === 1 ? 'selezionata' : 'selezionate'}</Text>
                <IconButton label="×" accessibilityLabel="Annulla la selezione" onPress={clearSelection} />
              </View>
              <View style={styles.selectionActions}>
              <Chip
                label={selection.size === sorted.length ? 'Nessuna' : 'Tutte'}
                active={false}
                onPress={() => setSelection(selection.size === sorted.length ? new Set() : new Set(sorted.map((card) => card.id)))}
              />
              {!activeGroup && <Chip label="Aggiungi a…" active={showAddTo} color={game.color} onPress={() => setShowAddTo(!showAddTo)} />}
              <Pressable onPress={removeSelected} style={({ pressed }) => [styles.removeButton, pressed && styles.pressed]} accessibilityRole="button">
                <Text style={styles.removeText}>{activeGroup ? (activeSection ? 'Togli dalla sezione' : 'Togli dalla raccolta') : 'Rimuovi'}</Text>
              </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.filterBar}>
              <Chip label={activeFilters ? `Filtri · ${activeFilters}` : 'Filtri'} active={showFilters || activeFilters > 0} color={game.color} onPress={() => { setShowFilters(!showFilters); setShowSort(false); }} />
              <Chip label={`↕ ${SORTS.find((option) => option.id === sort)?.label}`} active={showSort || sort !== 'recent'} color={game.color} onPress={() => { setShowSort(!showSort); setShowFilters(false); }} />
              {activeFilters > 0 && <Chip label="Azzera" active={false} onPress={resetFilters} />}
              <Text style={styles.resultCount}>{filtered.length} {filtered.length === 1 ? 'risultato' : 'risultati'}</Text>
            </View>
          )}

          {selecting && showAddTo && !activeGroup && (
            <AddToGroupPanel
              groups={groups}
              color={game.color}
              count={selection.size}
              onChoose={(id) => void addSelectionTo(id, groups.find((group) => group.id === id)?.name ?? '')}
              onCreate={async (value) => { const id = await createNewGroup(value); await addSelectionTo(id, value.name); }}
              onCancel={() => setShowAddTo(false)}
            />
          )}

          {showSort && !selecting && (
            <View style={styles.filters}>
              <FilterRow
                label="Ordina per"
                value={sort}
                onChange={(value) => chooseSort(value as SortMode)}
                options={SORTS}
                color={game.color}
                hideAll
              />
            </View>
          )}

          {showFilters && !selecting && (
            <View style={styles.filters}>
              <FilterRow label="Rarità" value={rarity} onChange={setRarity} options={facets.rarities.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="Colore" value={color} onChange={setColor} options={colorOptions} color={game.color} />
              <FilterMenu
                label="Set" value={expansion} values={facets.expansions} count={(v) => facets.counts.set.get(v) ?? 0}
                open={openFilter === 'set'} onToggle={() => setOpenFilter(openFilter === 'set' ? null : 'set')}
                onChange={(v) => { setExpansion(v); setOpenFilter(null); }}
              />
              <FilterMenu
                label="Tipo" value={cardType} values={facets.types} count={(v) => facets.counts.type.get(v) ?? 0}
                open={openFilter === 'type'} onToggle={() => setOpenFilter(openFilter === 'type' ? null : 'type')}
                onChange={(v) => { setCardType(v); setOpenFilter(null); }}
              />
              <FilterMenu
                label={SUBTYPE_LABEL[game.id] ?? 'Sottotipo'} value={family} values={family === 'all' || subtypes.includes(family) ? subtypes : [family, ...subtypes]} count={(v) => facets.counts.subtype.get(v) ?? 0}
                open={openFilter === 'subtype'} onToggle={() => setOpenFilter(openFilter === 'subtype' ? null : 'subtype')}
                onChange={(v) => { setFamily(v); setOpenFilter(null); }}
              />
            </View>
          )}
        </>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <FlatList
        data={sorted}
        extraData={selection}
        key={`${viewMode}-${columns}`}
        numColumns={viewMode === 'grid' ? columns : 1}
        columnWrapperStyle={viewMode === 'grid' ? { gap } : undefined}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={header}
        renderItem={({ item }) => viewMode === 'grid'
          ? <GridCard card={item} deck={inGroup} game={game} width={tileWidth} price={priceOf(item)} selected={selection.has(item.id)} selecting={selecting} onPress={() => openCard(item)} onLongPress={() => toggleSelected(item)} />
          : <ListCard card={item} deck={inGroup} game={game} price={priceOf(item)} selected={selection.has(item.id)} selecting={selecting} onPress={() => openCard(item)} onLongPress={() => toggleSelected(item)} onQuantity={(delta) => void changeQuantity(item, delta)} />}
        ListEmptyComponent={allCards.length === 0 ? <EmptyBinder game={game} /> : activeGroup && cards.length === 0 ? (
          <View style={styles.noResults}>
            <Text style={type.heading}>{activeSection || groupSections.length ? `«${sectionName}» è vuota` : `${groupLabel(activeGroup)} è vuota`}</Text>
            <Text style={[type.body, styles.centerText]}>Scegli le carte dalla tua collezione.</Text>
            <Chip label="＋ Scegli dalla collezione" active={false} color={game.color} onPress={() => setPicking(true)} />
          </View>
        ) : (
          <View style={styles.noResults}>
            <Text style={type.heading}>Nessun risultato</Text>
            <Text style={[type.body, styles.centerText]}>Prova un altro nome o togli qualche filtro.</Text>
            {activeFilters > 0 && <Chip label="Azzera filtri" active={false} onPress={resetFilters} />}
          </View>
        )}
        ListFooterComponent={filtered.length > 0 ? <Text style={styles.footerHint}>{selecting ? 'Tocca le carte da selezionare' : 'Tocca una carta per modificarla · tienila premuta per selezionarne più di una'}</Text> : undefined}
      />
      {activeGroup && (
        <GroupCardPicker
          visible={picking}
          game={game}
          title={activeSection ? `${groupLabel(activeGroup)} · ${activeSection.name}` : groupLabel(activeGroup)}
          deck={inGroup}
          cards={allCards}
          current={activeContents}
          onCancel={() => setPicking(false)}
          onConfirm={(changes) => void savePicked(changes)}
        />
      )}
    </SafeAreaView>
  );
}

function FilterRow({ label, value, onChange, options, color, hideAll }: { label: string; value: string; onChange: (v: string) => void; options: { value?: string; id?: string; label: string }[]; color: string; hideAll?: boolean }) {
  if (!options.length) return null;
  const choices = options.map((option) => ({ value: option.value ?? option.id ?? '', label: option.label }));
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterOptions}>
        {(hideAll ? choices : [{ value: 'all', label: 'Tutti' }, ...choices]).map((option) => (
          <Chip key={option.value} label={option.label} active={value === option.value} color={color} onPress={() => onChange(option.value)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** A filter with many values (sets, types): a compact menu instead of a row of chips. */
function FilterMenu({ label, value, values, count, open, onToggle, onChange }: {
  label: string; value: string; values: string[]; count: (value: string) => number;
  open: boolean; onToggle: () => void; onChange: (value: string) => void;
}) {
  if (!values.length) return null;
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <Dropdown
        value={value === 'all' ? 'Tutti' : value}
        open={open}
        onToggle={onToggle}
        options={[
          { key: 'all', label: 'Tutti', active: value === 'all', onPress: () => onChange('all') },
          ...values.map((option) => ({ key: option, label: option, meta: String(count(option)), active: option === value, onPress: () => onChange(option) })),
        ]}
      />
    </View>
  );
}

/** "€ 1.20" for an exact match, "≈ € 1.20" when the price refers to a slightly different copy. */
function priceText(match: ShownPrice | undefined) {
  if (match === undefined) return null;
  if (match.price === null) return '€ —';
  return `${match.approximate ? '≈ ' : ''}€ ${match.price.toFixed(2)}`;
}

/** A card as shown: in a deck or group, `quantity` is the copies there and `owned` those in the collection. */
type ShownCard = BinderCard & { owned?: number };

/** Copies a deck still needs, e.g. 4 wanted and 1 owned → 3. */
const missingOf = (card: ShownCard) => Math.max(0, card.quantity - (card.owned ?? card.quantity));

type CardProps = { card: ShownCard; deck: boolean; game: Game; price: ShownPrice | undefined; selected: boolean; selecting: boolean; onPress: () => void; onLongPress: () => void };

function SelectMark({ selected, color }: { selected: boolean; color: string }) {
  return (
    <View style={[styles.selectMark, selected && { backgroundColor: color, borderColor: color }]}>
      {selected ? <Text style={styles.selectCheck}>✓</Text> : null}
    </View>
  );
}

function GridCard({ card, deck, game, width, price, selected, selecting, onPress, onLongPress }: CardProps & { width: number }) {
  const priceLabel = priceText(price);
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={400} style={({ pressed }) => [styles.gridCard, { width }, pressed && styles.pressed]} accessibilityLabel={`${card.name}, ${card.quantity} copie`} accessibilityState={{ selected }}>
      <View>
        <CardArt uri={card.imageUri} game={game} width={width} style={selecting && !selected ? styles.dimmed : undefined} />
        {deck ? (
          <View style={[styles.qtyBadge, missingOf(card) > 0 && styles.qtyMissing]}><Text style={styles.qtyText}>{Math.min(card.owned ?? card.quantity, card.quantity)}/{card.quantity}</Text></View>
        ) : card.quantity > 1 && <View style={styles.qtyBadge}><Text style={styles.qtyText}>×{card.quantity}</Text></View>}
        {selecting && <View style={styles.selectCorner}><SelectMark selected={selected} color={game.color} /></View>}
      </View>
      <Text style={styles.gridName} numberOfLines={1}>{card.name}</Text>
      <Text style={styles.gridMeta} numberOfLines={1}>{priceLabel ?? card.collectorNumber ?? card.setName ?? ' '}</Text>
    </Pressable>
  );
}

function ListCard({ card, deck, game, price, selected, selecting, onPress, onLongPress, onQuantity }: CardProps & { onQuantity: (delta: number) => void }) {
  const priceLabel = priceText(price);
  const altName = card.nameEn && card.nameEn !== card.name ? card.nameEn : null;
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} delayLongPress={400} style={({ pressed }) => [styles.listCard, selected && { borderColor: game.color }, pressed && styles.pressed]} accessibilityState={{ selected }}>
      {selecting && <SelectMark selected={selected} color={game.color} />}
      <CardArt uri={card.imageUri} game={game} width={54} />
      <View style={styles.listCopy}>
        <Text style={styles.listName} numberOfLines={1}>{card.name}</Text>
        {altName ? <Text style={styles.listAlt} numberOfLines={1}>{altName}</Text> : null}
        <Text style={styles.listMeta} numberOfLines={1}>
          {[card.setName ?? 'Set non indicato', card.collectorNumber, card.language?.toUpperCase()].filter(Boolean).join(' · ')}
        </Text>
        <Text style={styles.listMeta} numberOfLines={1}>{[card.rarity, card.condition, card.foil ? 'Foil' : null].filter(Boolean).join(' · ')}</Text>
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
            <Pressable onPress={() => onQuantity(-1)} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]} accessibilityLabel={card.quantity > 1 ? 'Togli una copia' : 'Rimuovi la carta'}>
              <Text style={styles.stepText}>{card.quantity > 1 ? '−' : '×'}</Text>
            </Pressable>
            <Text style={[styles.listQty, { color: game.color }]}>{card.quantity}</Text>
            <Pressable onPress={() => onQuantity(1)} hitSlop={6} style={({ pressed }) => [styles.stepButton, pressed && styles.pressed]} accessibilityLabel="Aggiungi una copia">
              <Text style={styles.stepText}>+</Text>
            </Pressable>
          </View>
        )}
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
  selectionBar: { gap: 8, marginBottom: 14, padding: 8, paddingLeft: 12, borderRadius: radius.md, borderWidth: 1, backgroundColor: colors.surface },
  selectionTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectionActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  selectionCount: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '800' },
  notice: { color: colors.text, fontSize: 13, fontWeight: '700', padding: 10, borderRadius: radius.md, borderWidth: 1, backgroundColor: colors.surface, marginBottom: 14 },
  qtyMissing: { backgroundColor: '#B8433D' },
  removeButton: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: '#E0605A', alignItems: 'center', justifyContent: 'center' },
  removeText: { color: '#1A0B0A', fontSize: 13, fontWeight: '900' },
  selectMark: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: '#FFFFFFAA', backgroundColor: '#00000066', alignItems: 'center', justifyContent: 'center' },
  selectCheck: { color: colors.accentInk, fontSize: 13, fontWeight: '900' },
  selectCorner: { position: 'absolute', top: 5, left: 5 },
  dimmed: { opacity: 0.55 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepButton: { width: 30, height: 30, borderRadius: 10, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: -1 },
});
