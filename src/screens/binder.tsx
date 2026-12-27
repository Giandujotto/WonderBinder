import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BackHandler, FlatList, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { BinderCard, getGame, listCards, removeCard, removeCards, setCardQuantity } from '../db/cards';
import Storage from 'expo-sqlite/kv-store';
import { normalizeText } from '../catalog/cache';
import { Chip, IconButton, ScanButton, ScreenHeader } from '../components/ui';
import { useSetMarks, withCode } from '../catalog/setMarks';
import { EmptyBinder, GridCard, ListCard, type ShownCard } from '../components/binder/BinderCards';
import { FilterMenu, FilterRow } from '../components/binder/BinderFilters';

import { shownPrice, useBinderPrices, type PriceSource, type ReloadOutcome, type ShownPrice } from './binderPrices';
import { GroupCardPicker } from '../components/GroupCardPicker';
import { AddToGroupPanel, GroupBar, groupLabel, SectionBar } from '../components/Groups';
import {
  addCardsToGroup, createGroup, createSection, deleteGroup, deleteSection, listGroupContents, listGroups, listSections, MAIN_SECTION,
  removeCardsFromGroup, renameGroup, renameSection, setGroupQuantity, type CardGroup, type GroupSection, type GroupSections,
} from '../db/groups';
import { typesOf } from '../catalog/cardTypes';
import { dataKeyOf, type CardData } from '../catalog/cardData';
import { loadGameData } from '../catalog/gameData';
import { deckRows } from '../decks/deckData';
import { colorLabel, formatLabel, legalityMark } from '../decks/rules';
import { COST_LABEL, gameFacets, NO_FILTERS, passesGameFilters, PRICE_BANDS, USES, type GameFilters } from './gameFilters';
import { confirmAction, offerAction } from '../dialogs';
import { colors, radius, type } from '../theme';

const MAGIC_COLORS = [
  { value: 'W', label: 'Bianco' }, { value: 'U', label: 'Blu' }, { value: 'B', label: 'Nero' },
  { value: 'R', label: 'Rosso' }, { value: 'G', label: 'Verde' },
];

const SUBTYPE_LABEL: Record<string, string> = { magic: 'Sottotipo', onepiece: 'Famiglia', yugioh: 'Tipo mostro', pokemon: 'Stadio' };
const COLOR_TITLE: Record<string, string> = { lorcana: 'Inchiostro', riftbound: 'Dominio', pokemon: 'Energia' };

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
const RELOAD_NOTICES: Record<ReloadOutcome, string> = {
  updated: 'Prezzi aggiornati',
  recent: 'Prezzi già aggiornati da pochi minuti',
  partial: 'Alcuni prezzi non sono arrivati: per quelli restano i precedenti',
  failed: 'Prezzi non aggiornati: restano i precedenti. Controlla la connessione e riprova',
};
const PRICE_SOURCE_KEY = 'settings:priceSource';

export default function BinderScreen() {
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ game?: string }>();
  const game = getGame(params.game);
  const { width } = useWindowDimensions();
  /** Every row of the game, cards wanted by a deck but not owned included. */
  const [everyCard, setEveryCard] = useState<BinderCard[]>([]);
  const allCards = useMemo(() => everyCard.filter((card) => card.quantity > 0), [everyCard]);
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
  const [gameFilters, setGameFilters] = useState<GameFilters>(NO_FILTERS);
  const [gameData, setGameData] = useState<Map<string, CardData>>(() => new Map());
  const [loadingData, setLoadingData] = useState(false);
  const [openFilter, setOpenFilter] = useState<'set' | 'type' | 'subtype' | 'archetype' | 'legality' | null>(null);
  const [priceSource, setPriceSource] = useState<PriceSource>('cardtrader');
  const [sort, setSort] = useState<SortMode>('recent');
  const [showSort, setShowSort] = useState(false);
  /** Cards chosen with a long press; while not empty, a tap selects instead of opening. */
  const [selection, setSelection] = useState<Set<number>>(() => new Set());
  const selecting = selection.size > 0;

  useEffect(() => {
    void Storage.getItem(PRICE_SOURCE_KEY).then((value) => { if (value === 'cardmarket') setPriceSource('cardmarket'); }).catch(() => undefined);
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
      listCards(db, game.id, true), listGroups(db, game.id), listGroupContents(db, game.id), listSections(db, game.id),
    ]);
    setEveryCard(found);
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
    // Another printing of the same card counts as owned too.
    const rows = new Map(deckRows(everyCard, groupContents.get(activeGroup.id), groupSections).filter((row) => row.sectionId === activeSectionId).map((row) => [row.card.id, row]));
    return everyCard.flatMap((card) => {
      const row = rows.get(card.id);
      return row ? [{ ...card, quantity: row.copies, owned: row.owned }] : [];
    });
  }, [allCards, everyCard, activeGroup, groupContents, groupSections, activeSectionId]);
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

  // Levels, text and legality are read when something on screen needs them: the filters or a deck.
  const format = activeGroup?.format ?? null;
  const needsData = showFilters || format !== null || [gameFilters.cost, gameFilters.counter, gameFilters.power, gameFilters.atk, gameFilters.def, gameFilters.inkwell, gameFilters.attribute, gameFilters.archetype, gameFilters.legality].some((value) => value !== 'all');
  const dataKey = needsData ? cards.map(dataKeyOf).join('|') : '';
  useEffect(() => {
    if (!dataKey) return undefined;
    let active = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows that the answer is on its way.
    setLoadingData(true);
    loadGameData(db, cards)
      .then((found) => { if (active) setGameData((current) => new Map([...current, ...found])); })
      .catch((error) => console.warn('Card data not available', error))
      .finally(() => { if (active) setLoadingData(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- dataKey stands for the cards.
  }, [db, dataKey]);
  const dataOf = useCallback((card: BinderCard) => gameData.get(dataKeyOf(card) ?? ''), [gameData]);
  const dataFacets = useMemo(() => gameFacets(game.id, cards.map(dataOf)), [game.id, cards, dataOf]);
  /** One object per card, kept while nothing changes, for the memoized tiles. */
  const marks = useMemo(() => new Map(cards.map((card) => [card.id, legalityMark(dataOf(card), format)])), [cards, dataOf, format]);
  /** Cards used by at least one collection. */
  const collected = useMemo(() => new Set([...groupContents.values()].flatMap((group) => [...group.values()].flatMap((list) => [...list.keys()]))), [groupContents]);

  // Types and search text worked out once per card, not at every keystroke or filter change.
  const details = useMemo(() => new Map(cards.map((card) => [card.id, {
    ...typesOf(card),
    haystack: [card.name, card.nameEn, card.nameIt, card.setName, card.collectorNumber].map(normalizeText).join('\n'),
  }])), [cards]);
  const detailsOf = useCallback((card: BinderCard) => details.get(card.id) ?? { types: [], subtypes: [], haystack: '' }, [details]);

  const setMarks = useSetMarks(game.id);
  /** Yu-Gi-Oh! set codes, from the numbers of the cards. */
  const numberCodes = useMemo(() => new Map(game.id === 'yugioh' ? cards.flatMap((card) => (card.setName && card.collectorNumber?.includes('-') ? [[card.setName, card.collectorNumber.split('-')[0]] as const] : [])) : []), [cards, game.id]);
  const lookOfSet = (name: string) => ({ label: withCode(name, setMarks.get(name)?.code ?? numberCodes.get(name)), icon: setMarks.get(name)?.icon });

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
    : game.id === 'yugioh' ? [] : facets.colors.map((value) => ({ value, label: colorLabel(value) }));

  const activeFilters = [rarity, expansion, color, cardType, family, ...Object.values(gameFilters)].filter((value) => value !== 'all').length;

  const { prices, marketPrices, hasCardTrader, reload, reloading, searching } = useBinderPrices(db, everyCard, setEveryCard);
  const source: PriceSource = priceSource === 'cardtrader' && hasCardTrader ? 'cardtrader' : 'cardmarket';
  // One price object per card, kept while the prices do not change: the memoized tiles stay as they are.
  const priceMap = useMemo(() => new Map<number, ShownPrice | undefined>(cards.map((card) => [card.id, shownPrice(source, card, marketPrices, prices)])), [cards, source, marketPrices, prices]);

  const filtered = useMemo(() => {
    const q = normalizeText(query);
    return cards.filter((card) => {
      const info = detailsOf(card);
      return (!q || info.haystack.includes(q))
        && (rarity === 'all' || card.rarity === rarity)
        && (expansion === 'all' || card.setName === expansion)
        && (color === 'all' || card.colors?.includes(color))
        && (cardType === 'all' || info.types.includes(cardType))
        && (family === 'all' || info.subtypes.includes(family))
        && passesGameFilters(game.id, gameFilters, { data: dataOf(card), price: priceMap.get(card.id)?.price, quantity: card.quantity, inCollection: collected.has(card.id) });
    });
  }, [cards, query, rarity, expansion, color, cardType, family, detailsOf, game.id, gameFilters, dataOf, priceMap, collected]);

  const totalCopies = cards.reduce((sum, card) => sum + card.quantity, 0);
  const priceOf = useCallback((card: BinderCard) => priceMap.get(card.id), [priceMap]);
  const loadedPrices = source === 'cardtrader' ? prices : marketPrices;
  // No total when no card has a price (e.g. One Piece on Cardmarket).
  const totalValue = loadedPrices && cards.some((card) => priceOf(card)?.price != null)
    ? cards.reduce((sum, card) => sum + (priceOf(card)?.price ?? 0) * card.quantity, 0)
    : null;
  const missingPrices = loadedPrices ? cards.filter((card) => priceOf(card)?.price === null).length : 0;
  /** CardTrader's prices arrive a few sets at a time. */
  const pendingPrices = loadedPrices ? cards.filter((card) => priceOf(card) === undefined).length : 0;
  const approximatePrices = loadedPrices ? cards.some((card) => priceOf(card)?.approximate) : false;
  const askForToken = () => offerAction(
    'Serve il token CardTrader',
    'Per vedere questi prezzi inserisci il tuo token personale CardTrader nelle impostazioni, alla voce “Prezzi · CardTrader”.',
    'Apri impostazioni',
    () => {
      // Already chosen when the user comes back with the token.
      choosePriceSource('cardtrader');
      router.push('/cardtrader');
    },
  );
  /** Prices are already on their way: nothing to ask again. */
  const loadingPrices = reloading || !loadedPrices || (source === 'cardtrader' && searching);
  const reloadPrices = async () => {
    if (loadingPrices) return;
    showNotice(RELOAD_NOTICES[await reload(source, cards)]);
  };
  const sourceLabel = source === 'cardtrader' ? 'CardTrader' : 'Cardmarket';

  const sorted = useMemo(() => {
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
  }, [filtered, sort, priceOf]);

  const resetFilters = () => { setRarity('all'); setExpansion('all'); setColor('all'); setCardType('all'); setFamily('all'); setGameFilters(NO_FILTERS); setOpenFilter(null); };
  const setGameFilter = (key: keyof GameFilters) => (value: string) => { setGameFilters((current) => ({ ...current, [key]: value })); setOpenFilter(null); };

  const toggleSelected = useCallback((card: BinderCard) => setSelection((current) => {
    const next = new Set(current);
    if (next.has(card.id)) next.delete(card.id);
    else next.add(card.id);
    return next;
  }), []);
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
  const openCard = useCallback((card: BinderCard) => {
    if (selecting) toggleSelected(card);
    else router.push({ pathname: '/add-card', params: { game: game.id, cardId: String(card.id) } });
  }, [selecting, toggleSelected, game.id]);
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
    setEveryCard((current) => current.map((item) => (item.id === card.id ? { ...item, quantity: item.quantity + delta } : item)));
    await setCardQuantity(db, card.id, card.quantity + delta);
  };
  // The list rows get one function that always calls the latest changeQuantity, so they need not redraw.
  const changeQuantityRef = useRef(changeQuantity);
  useEffect(() => { changeQuantityRef.current = changeQuantity; });
  const onQuantity = useCallback((card: ShownCard, delta: number) => void changeQuantityRef.current(card, delta), []);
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
        right={<ScanButton color={game.color} accessibilityLabel={`Scansiona carte ${game.label}`} onPress={() => router.push({ pathname: '/camera', params: { game: game.id } })} />}
      />

      {!selecting && (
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
                {sourceLabel}{pendingPrices ? ` · ${pendingPrices} in arrivo…` : ''}{missingPrices ? ` · ${missingPrices} senza prezzo` : ''}
              </Text>
            </View>
          )}
        </View>
        {hasCardTrader !== null && allCards.length > 0 && (
          <View style={styles.sourceRow}>
            <Text style={type.caption}>Prezzi da</Text>
            <Chip label="Cardmarket" active={source === 'cardmarket'} color={game.color} onPress={() => choosePriceSource('cardmarket')} />
            <Chip label="CardTrader" active={source === 'cardtrader'} color={game.color} onPress={hasCardTrader ? () => choosePriceSource('cardtrader') : askForToken} />
            {cards.length > 0 && <Chip label={loadingPrices ? 'Aggiorno…' : '↻ Aggiorna'} active={false} onPress={() => void reloadPrices()} />}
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
        {activeGroup ? (
          <View style={styles.sourceRow}>
            <Chip label={format ? `Deck ${formatLabel(game.id, format)}: controllo e strumenti ›` : 'Strumenti deck ›'} active={format !== null} color={game.color} onPress={() => router.push({ pathname: '/deck', params: { game: game.id, group: String(activeGroup.id) } })} />
            <Chip label="＋ Carta che non ho" active={false} onPress={() => router.push({ pathname: '/add-card', params: { game: game.id, groupId: String(activeGroup.id), sectionId: String(activeSectionId) } })} />
          </View>
        ) : allCards.length > 0 && (
          <View style={styles.sourceRow}>
            <Chip label="Completamento set ›" active={false} onPress={() => router.push({ pathname: '/sets', params: { game: game.id } })} />
          </View>
        )}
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
              <FilterRow label={COLOR_TITLE[game.id] ?? 'Colore'} value={color} onChange={setColor} options={colorOptions} color={game.color} />
              <FilterMenu
                label="Set" value={expansion} values={facets.expansions} count={(v) => facets.counts.set.get(v) ?? 0} look={lookOfSet}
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
              {loadingData && dataFacets.legality.length === 0 && dataFacets.cost.length === 0 && <Text style={type.caption}>Carico costi, livelli e formati…</Text>}
              <FilterRow label={COST_LABEL[game.id]} value={gameFilters.cost} onChange={setGameFilter('cost')} options={dataFacets.cost.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="Counter" value={gameFilters.counter} onChange={setGameFilter('counter')} options={dataFacets.counter.map((v) => ({ value: v, label: v === '0' ? 'Nessuno' : `+${v}` }))} color={game.color} />
              <FilterRow label="Potenza" value={gameFilters.power} onChange={setGameFilter('power')} options={dataFacets.power.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterRow label="ATK" value={gameFilters.atk} onChange={setGameFilter('atk')} options={dataFacets.atk} color={game.color} />
              <FilterRow label="DEF" value={gameFilters.def} onChange={setGameFilter('def')} options={dataFacets.def} color={game.color} />
              <FilterRow label="Va nel calamaio" value={gameFilters.inkwell} onChange={setGameFilter('inkwell')} options={dataFacets.inkwell} color={game.color} />
              <FilterRow label="Attributo" value={gameFilters.attribute} onChange={setGameFilter('attribute')} options={dataFacets.attribute.map((v) => ({ value: v, label: v }))} color={game.color} />
              <FilterMenu
                label="Archetipo" value={gameFilters.archetype} values={dataFacets.archetype} count={(v) => dataFacets.counts.archetype.get(v) ?? 0}
                open={openFilter === 'archetype'} onToggle={() => setOpenFilter(openFilter === 'archetype' ? null : 'archetype')} onChange={setGameFilter('archetype')}
              />
              <FilterMenu
                label="Formato" value={gameFilters.legality} values={dataFacets.legality} count={(v) => dataFacets.counts.legality.get(v) ?? 0}
                open={openFilter === 'legality'} onToggle={() => setOpenFilter(openFilter === 'legality' ? null : 'legality')} onChange={setGameFilter('legality')}
              />
              <FilterRow label="Prezzo" value={gameFilters.price} onChange={setGameFilter('price')} options={PRICE_BANDS} color={game.color} />
              {!inGroup && <FilterRow label="Uso" value={gameFilters.use} onChange={setGameFilter('use')} options={USES} color={game.color} />}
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
          ? <GridCard card={item} deck={inGroup} mark={marks.get(item.id)} game={game} width={tileWidth} price={priceOf(item)} selected={selection.has(item.id)} selecting={selecting} onPress={openCard} onLongPress={toggleSelected} />
          : <ListCard card={item} deck={inGroup} mark={marks.get(item.id)} game={game} set={item.setName ? setMarks.get(item.setName) : undefined} price={priceOf(item)} selected={selection.has(item.id)} selecting={selecting} onPress={openCard} onLongPress={toggleSelected} onQuantity={onQuantity} />}
        ListEmptyComponent={allCards.length === 0 && !activeGroup ? <EmptyBinder game={game} /> : activeGroup && cards.length === 0 ? (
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
  noResults: { alignItems: 'center', gap: 10, paddingTop: 30 },
  centerText: { textAlign: 'center' },
  footerHint: { ...type.caption, textAlign: 'center', marginTop: 8 },
  selectionBar: { gap: 8, marginBottom: 14, padding: 8, paddingLeft: 12, borderRadius: radius.md, borderWidth: 1, backgroundColor: colors.surface },
  selectionTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  selectionActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  selectionCount: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '800' },
  notice: { color: colors.text, fontSize: 13, fontWeight: '700', padding: 10, borderRadius: radius.md, borderWidth: 1, backgroundColor: colors.surface, marginBottom: 14 },
  removeButton: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, backgroundColor: '#E0605A', alignItems: 'center', justifyContent: 'center' },
  removeText: { color: '#1A0B0A', fontSize: 13, fontWeight: '900' },
});
