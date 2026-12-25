import { useEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { notify } from '../src/dialogs';
import { addOrMergeCard, addWantedCard, CONDITIONS, GAMES, getCard, getGame, languagesFor, updateCard, type BinderCard, type GameId, type NewCard } from '../src/db/cards';
import { useCatalogProviders } from '../src/catalog';
import { MAX_RESULTS } from '../src/catalog/cache';
import { getCardmarketPrices, type MarketPrice } from '../src/catalog/cardmarket';
import { findPrinting } from '../src/catalog/relink';
import { bestPrinting, catalogFields, catalogImage, storedCatalogCard } from '../src/catalog/save';
import type { CatalogCard, CatalogPrinting } from '../src/catalog/types';
import { hasFinish, onlyFoil, printingInLanguage, versionKeyOf, versionsOf } from '../src/catalog/versions';
import { promoVersions, regularVersion, foldedPromoSets } from '../src/catalog/promos';
import { CardArt, Chip, ScanButton, ScreenHeader, SectionLabel } from '../src/components/ui';
import { ArtViewer, CardInfoPanel, useCardData } from '../src/components/CardInfo';
import { Dropdown } from '../src/components/Dropdown';
import { codeOfSet, useSetMarks, withCode } from '../src/catalog/setMarks';
import { groupLabel } from '../src/components/Groups';
import { groupsOfCard, leaveGroup, listGroupContents, listGroups, MAIN_SECTION, setGroupQuantity, type CardGroup } from '../src/db/groups';
import { useHiddenGames } from '../src/games';
import { colors, radius, type } from '../src/theme';

const EXTRAS_KEY = 'search:magic:extras';
/** Results shown at first; the others open with "Mostra altre". */
const RESULTS_STEP = 12;

const setKeyOf = (printing: CatalogPrinting) => printing.setId ?? printing.setCode ?? printing.setName ?? printing.externalId;
const numberLabel = (printing: CatalogPrinting | undefined) =>
  printing ? printing.collectorNumberLabel ?? (printing.collectorNumber ? `#${printing.collectorNumber}` : '—') : '—';

export default function AddCardScreen() {
  const db = useSQLiteContext();
  const providers = useCatalogProviders();
  const hiddenGames = useHiddenGames();
  const params = useLocalSearchParams<{ game?: string; cardId?: string; groupId?: string; sectionId?: string }>();
  /** Set when a deck asks for a card that is not in the binder: it is saved as a card to get. */
  const wantedFor = params.groupId ? Number(params.groupId) : null;
  const editingId = params.cardId ? Number(params.cardId) : null;
  const isEditing = editingId !== null && Number.isFinite(editingId);

  const [existing, setExisting] = useState<BinderCard | null>(null);
  const [game, setGame] = useState<GameId>(getGame(params.game).id);
  const [name, setName] = useState('');
  const [manualSet, setManualSet] = useState('');
  const [collectorNumber, setCollectorNumber] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [condition, setCondition] = useState('Near Mint');
  const [foil, setFoil] = useState(false);
  const [language, setLanguage] = useState<string | null>(null);
  /** Set when a saved card is reopened: its language is the owned copy's, not the catalog's. */
  const keepLanguage = useRef(false);
  const [market, setMarket] = useState<MarketPrice | null>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogCard[]>([]);
  const [shown, setShown] = useState(RESULTS_STEP);
  /** Magic only: also tokens, emblems, art cards, minigames… Remembered between searches. */
  const [extras, setExtras] = useState(false);
  useEffect(() => {
    void Storage.getItem(EXTRAS_KEY).then((value) => setExtras(value === '1')).catch(() => undefined);
  }, []);
  const toggleExtras = () => {
    const next = !extras;
    setExtras(next);
    void Storage.setItem(EXTRAS_KEY, next ? '1' : '0').catch(() => undefined);
  };
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [selected, setSelected] = useState<CatalogCard | null>(null);
  const [printings, setPrintings] = useState<CatalogPrinting[]>([]);
  const [printingsLoading, setPrintingsLoading] = useState(false);
  const [printingsNote, setPrintingsNote] = useState('');
  const [selectedSetKey, setSelectedSetKey] = useState('');
  const [selectedPrintingId, setSelectedPrintingId] = useState('');
  const [openMenu, setOpenMenu] = useState<'set' | 'printing' | null>(null);
  const [saving, setSaving] = useState(false);
  /** Decks and groups of this game, and the copies of the edited card in each. */
  const [groups, setGroups] = useState<CardGroup[]>([]);
  const [memberships, setMemberships] = useState<Map<number, number>>(() => new Map());

  const currentGame = getGame(game);
  const provider = providers[game];

  // Edit mode: load the saved card once.
  useEffect(() => {
    if (!isEditing || editingId === null) return;
    void getCard(db, editingId).then((card) => {
      if (!card) return;
      setExisting(card);
      setGame(card.game);
      setName(card.name);
      setManualSet(card.setName ?? '');
      setCollectorNumber(card.collectorNumber ?? '');
      setQuantity(Math.max(1, card.quantity));
      setCondition(card.condition);
      setFoil(card.foil);
      setLanguage(card.language);
      // Catalog cards reopen on the catalog: set and version are chosen from a list, never typed.
      const catalogCard = storedCatalogCard(card);
      if (catalogCard) {
        keepLanguage.current = true;
        setPrintingsLoading(true);
        setSelected(catalogCard);
      } else {
        // Saved without its catalog id: found again by name, set and number, and linked when it is saved.
        void findPrinting(card, providers[card.game]).then((found) => {
          if (!found) return;
          keepLanguage.current = Boolean(card.language);
          setSelected((current) => current ?? found);
        }).catch(() => undefined);
      }
      void getCardmarketPrices([card]).then((prices) => setMarket(prices[card.id] ?? null)).catch(() => undefined);
      void Promise.all([listGroups(db, card.game), groupsOfCard(db, card.id)]).then(([found, member]) => {
        setGroups(found);
        setMemberships(member);
      }).catch(() => undefined);
    });
  }, [db, editingId, isEditing, providers]);

  // Debounced catalog search.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      setSearchError('');
      try {
        const found = await provider.search(trimmed, controller.signal, { extras: game === 'magic' && extras });
        if (!controller.signal.aborted) { setResults(found); setShown(provider.resultLimit?.(trimmed) ?? RESULTS_STEP); }
      } catch (error) {
        if (controller.signal.aborted) return;
        console.warn('Catalog search failed', error);
        setResults([]);
        setSearchError('Catalogo non raggiungibile. Controlla la connessione o inserisci la carta a mano.');
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 450);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, provider, extras, game]);

  // Printings of the chosen card.
  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    provider.getPrintings(selected, controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        const ordered = [...found].sort((a, b) => (b.setReleasedAt ?? '').localeCompare(a.setReleasedAt ?? ''));
        const preferred = bestPrinting(game, ordered, selected) ?? ordered[0];
        setPrintings(ordered);
        setSelectedSetKey(preferred ? setKeyOf(preferred) : '');
        setSelectedPrintingId(preferred?.externalId ?? '');
        if (!keepLanguage.current) setLanguage(preferred?.language ?? null);
        keepLanguage.current = false;
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        console.warn('Printings lookup failed', error);
        setPrintings([selected]);
        setSelectedSetKey(setKeyOf(selected));
        setSelectedPrintingId(selected.externalId);
        setPrintingsNote('Non è stato possibile caricare tutte le stampe: è disponibile quella trovata.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setPrintingsLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- game changes together with provider.
  }, [selected, provider]);

  const setMarks = useSetMarks(game);
  const iconOf = (option: CatalogPrinting | undefined) => (option?.setName ? setMarks.get(option.setName)?.icon : undefined);
  /** Promo sets reached from the promo choice of their main set: not listed as sets. */
  const foldedSets = useMemo(() => foldedPromoSets(printings), [printings]);
  const setOptions = useMemo(() => {
    const options = new Map<string, CatalogPrinting>();
    for (const printing of printings) {
      if (foldedSets.has(printing.setCode?.toUpperCase() ?? '')) continue;
      if (!options.has(setKeyOf(printing))) options.set(setKeyOf(printing), printing);
    }
    return [...options.entries()].map(([key, printing]) => ({ key, printing }));
  }, [printings, foldedSets]);
  const printingsInSet = useMemo(() => printings.filter((p) => setKeyOf(p) === selectedSetKey), [printings, selectedSetKey]);
  const printing = printingsInSet.find((p) => p.externalId === selectedPrintingId) ?? printingsInSet[0];
  /** Versions of the card in the set (number, rarity, artwork): the language is chosen apart. */
  const versions = useMemo(() => versionsOf(printingsInSet), [printingsInSet]);
  const version = versions.find((item) => item.key === (printing ? versionKeyOf(printing) : '')) ?? versions[0];

  // A printing made in one finish only (prerelease promos are foil) decides the copy's finish.
  const forcedFoil = game === 'magic' && selected ? onlyFoil(printing) : null;
  const copyFoil = forcedFoil ?? foil;

  const promos = useMemo(() => promoVersions(printings, printing), [printings, printing]);
  const regular = useMemo(() => regularVersion(printings, printing, language), [printings, printing, language]);
  /** One Piece names carry the version ("Shanks (Manga)"): here it is in its own menu. */
  const shownNameEn = printing?.nameEn ?? selected?.nameEn;
  const shownName = printing?.nameIt ?? selected?.nameIt ?? (game === 'onepiece' ? shownNameEn : undefined) ?? selected?.name;
  /** A stamped promo shows its main set, with the promo chosen below. */
  const foldedPromo = Boolean(printing && regular && foldedSets.has(printing.setCode?.toUpperCase() ?? ''));
  const shownSet = foldedPromo ? regular : printing;
  /** A stamped promo, or back to the set card: the language chosen for the copy stays. */
  const chooseVersion = (next: CatalogPrinting | undefined) => {
    if (!next) return;
    setSelectedSetKey(setKeyOf(next));
    setSelectedPrintingId(next.externalId);
    setOpenMenu(null);
  };

  /** The user's language choice also picks the catalog printing in that language, when there is one. */
  const chooseLanguage = (id: string) => {
    setLanguage(id);
    const match = version?.printings.find((p) => p.language === id);
    if (match) setSelectedPrintingId(match.externalId);
  };

  /** Another version in the same set, in the language already chosen when it exists. */
  const chooseCardVersion = (key: string) => {
    const next = versions.find((item) => item.key === key);
    const match = next ? printingInLanguage(next.printings, language) : undefined;
    if (match) setSelectedPrintingId(match.externalId);
    setOpenMenu(null);
  };

  /** A new set keeps the chosen language when the set has a printing in it. */
  const chooseSet = (key: string) => {
    const inSet = printings.filter((p) => setKeyOf(p) === key);
    const match = printingInLanguage(inSet, language);
    setSelectedSetKey(key);
    setSelectedPrintingId(match?.externalId ?? '');
    setOpenMenu(null);
  };

  /** Text and legality of the card on screen. */
  const shownFields = selected ? catalogFields(game, provider, printing ?? selected) : null;
  const cardData = useCardData(shownFields ? { ...shownFields, game } : null);
  const [viewing, setViewing] = useState(false);
  /** A card a deck wants, opened from it: saving it means it was found. */
  const isWanted = existing?.quantity === 0;

  const hasQuery = query.trim().length >= 2;
  const visibleResults = hasQuery ? results.slice(0, shown) : [];

  const resetPrintings = (loading: boolean) => {
    setPrintings([]);
    setSelectedSetKey('');
    setSelectedPrintingId('');
    setPrintingsNote('');
    setPrintingsLoading(loading);
  };

  const switchGame = (id: GameId) => {
    setGame(id);
    setSearching(false);
    setQuery('');
    setResults([]);
    setSelected(null);
    resetPrintings(false);
    setOpenMenu(null);
  };

  const chooseCard = (card: CatalogCard) => {
    resetPrintings(true);
    setSelected(card);
    setName(card.nameIt ?? card.name);
    setQuery('');
    setResults([]);
    setOpenMenu(null);
  };

  const clearSelection = () => {
    resetPrintings(false);
    setSelected(null);
    setOpenMenu(null);
  };

  /**
   * Puts the card in the main part of a collection, or takes it out of every section of it
   * (saved at once, the card stays in the binder).
   */
  const toggleGroup = async (group: CardGroup) => {
    if (!existing) return;
    const copies = memberships.has(group.id) ? 0 : existing.quantity;
    if (copies) await setGroupQuantity(db, group.id, existing.id, copies);
    else await leaveGroup(db, group.id, existing.id);
    setMemberships((current) => {
      const next = new Map(current);
      if (copies) next.set(group.id, copies);
      else next.delete(group.id);
      return next;
    });
  };

  const save = async () => {
    const displayName = (selected ? printing?.nameIt ?? selected.nameIt ?? printing?.name ?? selected.name : name).trim();
    if (!displayName) {
      notify('Nome mancante', 'Cerca la carta nel catalogo oppure scrivi il nome.');
      return;
    }
    if (selected && printingsLoading) {
      notify('Un momento', 'Sto ancora caricando set e versioni della carta.');
      return;
    }
    setSaving(true);
    try {
      let chosen: CatalogPrinting | undefined = selected ? printing ?? selected : undefined;
      if (chosen && provider.resolve) chosen = await provider.resolve(chosen).catch(() => chosen);

      const fields: Partial<NewCard> = chosen
        ? catalogFields(game, provider, chosen)
        : { name: name.trim(), setName: manualSet.trim() || null, collectorNumber: collectorNumber.trim() || null };
      const copy = { quantity, condition, foil: hasFinish(game) && copyFoil, language: language ?? fields.language ?? null };

      // Download the image only for a new printing (or an image that was never saved on the device).
      const samePrinting = Boolean(existing && chosen
        && existing.externalId === fields.externalId
        && existing.collectorNumber === fields.collectorNumber
        && (game !== 'yugioh' || existing.rarity === fields.rarity)
        && existing.setName === fields.setName);
      let imageUri: string | null = existing?.imageUri ?? null;
      // A remote picture is downloaded again only when it is the catalog's own (an earlier download
      // failed): CardTrader's picture of the exact version stays.
      // A card only wanted has no copy to picture yet: its catalog address is enough.
      if (chosen && wantedFor === null && (!samePrinting || !imageUri || imageUri === chosen.imageUrl)) imageUri = (await catalogImage(chosen)) ?? imageUri;

      if (wantedFor !== null) {
        const id = await addWantedCard(db, {
          game, name: displayName, nameEn: null, nameIt: null, externalId: null, source: null, setName: null, collectorNumber: null, rarity: null,
          colors: null, typeLine: null, purchasePrice: null, ...fields, ...copy, imageUri: chosen?.imageUrl ?? null,
        });
        const sectionId = Number(params.sectionId ?? MAIN_SECTION);
        const already = (await listGroupContents(db, game)).get(wantedFor)?.get(sectionId)?.get(id) ?? 0;
        await setGroupQuantity(db, wantedFor, id, already + quantity, sectionId);
        router.back();
        return;
      }

      let merged = false;
      if (existing) {
        merged = (await updateCard(db, { ...existing, ...fields, ...copy, game, imageUri })) !== existing.id;
      } else {
        merged = await addOrMergeCard(db, {
          game,
          name: displayName,
          nameEn: null,
          nameIt: null,
          externalId: null,
          source: null,
          setName: null,
          collectorNumber: null,
          rarity: null,
          colors: null,
          typeLine: null,
          purchasePrice: null,
         
          ...fields,
          ...copy,
          imageUri,
        });
      }
      const leave = () => {
        if (router.canGoBack()) router.back();
        else router.replace({ pathname: '/binder', params: { game } });
      };
      if (merged) {
        // The same copy was already in the binder: its quantity went up instead of a second row.
        notify('Carta già presente', `Ho aggiunto ${quantity} ${quantity === 1 ? 'copia' : 'copie'} alla stessa carta già nel raccoglitore.`, leave);
      } else {
        leave();
      }
    } catch (error) {
      console.error('Unable to save card', error);
      notify('Salvataggio non riuscito', 'La carta non è stata salvata. Riprova.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.headerWrap}>
          <ScreenHeader eyebrow={isEditing ? 'MODIFICA' : 'NUOVA CARTA'} title={isWanted ? 'Carta da trovare' : isEditing ? 'Modifica carta' : wantedFor !== null ? 'Carta che non ho' : 'Aggiungi carta'} />
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {!isEditing && wantedFor === null && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.gameRow}>
              {GAMES.filter((item) => item.id === game || !hiddenGames?.has(item.id)).map((item) => (
                <Chip key={item.id} label={`${item.symbol}  ${item.label}`} active={game === item.id} color={item.color} onPress={() => switchGame(item.id)} />
              ))}
            </ScrollView>
          )}

          {/* Catalog search */}
          {!selected && (
            <View style={styles.searchBlock}>
              <View style={styles.searchRow}>
                <View style={[styles.searchBox, { borderColor: query ? currentGame.color : colors.border }]}>
                  <Text style={styles.searchIcon}>⌕</Text>
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={`Cerca una carta ${currentGame.label}`}
                    placeholderTextColor={colors.muted}
                    style={styles.searchInput}
                    returnKeyType="search"
                    autoCorrect={false}
                    autoFocus={!isEditing}
                    accessibilityLabel={`Cerca carte ${currentGame.label}`}
                  />
                  {searching && hasQuery ? <ActivityIndicator color={currentGame.color} size="small" /> : null}
                  {query && !(searching && hasQuery) ? <Pressable onPress={() => setQuery('')} hitSlop={8}><Text style={styles.clear}>×</Text></Pressable> : null}
                </View>
              </View>
              <ScanButton
                label="Scansiona con la fotocamera"
                color={currentGame.color}
                onPress={() => router.push({ pathname: '/camera', params: { game } })}
                style={styles.scanButton}
              />
              <Text style={styles.hint}>{(hasQuery && searchError) || provider.searchHint}</Text>
              {game === 'magic' && (
                <Pressable onPress={toggleExtras} style={styles.extrasRow} accessibilityRole="checkbox" accessibilityState={{ checked: extras }}>
                  <View style={[styles.checkbox, extras && { backgroundColor: currentGame.color, borderColor: currentGame.color }]}>
                    {extras ? <Text style={styles.checkmark}>✓</Text> : null}
                  </View>
                  <Text style={styles.extrasText}>Includi extra: pedine, emblemi, carte arte, minigiochi, dungeon…</Text>
                </Pressable>
              )}
              {hasQuery && !searching && !searchError && results.length === 0 && (
                <Text style={styles.hint}>Nessun risultato: puoi inserire la carta a mano qui sotto.</Text>
              )}
              {visibleResults.length > 0 && (
                <View style={styles.results}>
                  {visibleResults.map((card, index) => {
                    const otherName = card.nameIt && card.nameEn && card.nameIt !== card.nameEn ? card.nameEn : undefined;
                    return (
                      <Pressable key={card.externalId} onPress={() => chooseCard(card)} style={({ pressed }) => [styles.result, index > 0 && styles.resultDivider, pressed && styles.pressed]}>
                        <CardArt uri={card.thumbnailUrl ?? card.imageUrl} game={currentGame} width={40} />
                        <View style={styles.resultCopy}>
                          <Text style={styles.resultName} numberOfLines={1}>{card.nameIt ?? card.name}</Text>
                          <Text style={styles.resultMeta} numberOfLines={1}>
                            {[otherName, game === 'onepiece' ? card.collectorNumber : undefined, card.typeLine ?? card.setName].filter(Boolean).join(' · ') || currentGame.label}
                          </Text>
                        </View>
                        <Text style={[styles.resultArrow, { color: currentGame.color }]}>›</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              {hasQuery && results.length > shown && (
                <Pressable onPress={() => setShown((count) => count + 2 * RESULTS_STEP)} accessibilityRole="button" style={({ pressed }) => [styles.more, pressed && styles.pressed]}>
                  <Text style={[styles.moreText, { color: currentGame.color }]}>Mostra altre ({results.length - shown})</Text>
                </Pressable>
              )}
              {hasQuery && results.length >= MAX_RESULTS && results.length <= shown && (
                <Text style={styles.hint}>Troppi risultati: scrivi qualche parola in più del nome.</Text>
              )}
              <Text style={styles.attribution}>Dati e immagini: {provider.label}</Text>
            </View>
          )}

          {/* Chosen card */}
          {selected && (
            <View style={[styles.selectedPanel, { borderColor: currentGame.border }]}>
              <View style={styles.selectedTop}>
                <Pressable onPress={() => setViewing(true)} accessibilityRole="button" accessibilityLabel="Ingrandisci la carta">
                  <CardArt uri={printing?.imageUrl ?? selected.imageUrl} game={currentGame} width={112} />
                  <Text style={styles.enlarge}>Ingrandisci</Text>
                </Pressable>
                <View style={styles.selectedCopy}>
                  <Text style={[type.eyebrow, { color: currentGame.color }]}>DAL CATALOGO</Text>
                  <Text style={styles.selectedName}>{shownName}</Text>
                  {shownNameEn && shownNameEn !== shownName ? (
                    <Text style={styles.selectedAlt}>{shownNameEn}</Text>
                  ) : null}
                  {printing?.rarity ? <Text style={styles.selectedMeta}>{printing.rarity}</Text> : null}
                  {!existing?.source && (
                    <Pressable onPress={clearSelection} style={({ pressed }) => [styles.changeButton, pressed && styles.pressed]}>
                      <Text style={styles.changeButtonText}>Cambia carta</Text>
                    </Pressable>
                  )}
                </View>
              </View>

              {printingsLoading ? (
                <View style={styles.loadingRow}><ActivityIndicator color={currentGame.color} /><Text style={styles.hint}>Carico set e versioni…</Text></View>
              ) : (
                <>
                  <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Set</Text>
                  <Dropdown
                    value={shownSet?.setName ? withCode(shownSet.setName, codeOfSet(setMarks, shownSet)) : 'Seleziona un set'}
                    icon={iconOf(shownSet)}
                    meta={shownSet?.setReleasedAt?.slice(0, 4)}
                    open={openMenu === 'set'}
                    onToggle={() => setOpenMenu(openMenu === 'set' ? null : 'set')}
                    options={setOptions.map(({ key, printing: option }) => ({
                      key,
                      label: withCode(option.setName ?? 'Set sconosciuto', codeOfSet(setMarks, option)),
                      icon: iconOf(option),
                      meta: option.setReleasedAt?.slice(0, 4),
                      active: key === (shownSet ? setKeyOf(shownSet) : selectedSetKey),
                      onPress: () => chooseSet(key),
                    }))}
                  />
                  {promos.length > 0 && (
                    <>
                      <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Promo con timbro</Text>
                      <View style={styles.promoRow}>
                        <Chip
                          label="Normale"
                          active={!promos.some((promo) => promo.printing.externalId === printing?.externalId)}
                          color={currentGame.color}
                          onPress={() => chooseVersion(regular)}
                        />
                        {promos.map((promo) => (
                          <Chip
                            key={promo.printing.externalId}
                            label={promo.label}
                            active={promo.printing.externalId === printing?.externalId}
                            color={currentGame.color}
                            onPress={() => chooseVersion(promo.printing)}
                          />
                        ))}
                      </View>
                    </>
                  )}
                  {foldedPromo ? null : versions.length > 1 ? (
                    <>
                      <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Versione</Text>
                      <Dropdown
                        value={version?.label ?? 'Seleziona una versione'}
                        open={openMenu === 'printing'}
                        onToggle={() => setOpenMenu(openMenu === 'printing' ? null : 'printing')}
                        options={versions.map((option) => ({
                          key: option.key,
                          label: option.label,
                          active: option.key === version?.key,
                          onPress: () => chooseCardVersion(option.key),
                        }))}
                      />
                    </>
                  ) : (
                    <Text style={styles.hint}>{version?.label ?? `Numero: ${numberLabel(printing)}`}</Text>
                  )}
                </>
              )}
              {printingsNote ? <Text style={styles.hint}>{printingsNote}</Text> : null}
            </View>
          )}

          {/* Manual fields (also used to edit cards added by hand) */}
          {!selected && (
            <View style={styles.formBlock}>
              <SectionLabel>{isEditing ? 'DETTAGLI' : 'OPPURE A MANO'}</SectionLabel>
              <Text style={styles.fieldLabel}>Nome carta</Text>
              <TextInput value={name} onChangeText={setName} placeholder="Nome stampato sulla carta" placeholderTextColor={colors.muted} style={styles.input} />
              <View style={styles.twoColumns}>
                <View style={styles.column}>
                  <Text style={styles.fieldLabel}>Set</Text>
                  <TextInput value={manualSet} onChangeText={setManualSet} placeholder="Espansione" placeholderTextColor={colors.muted} style={styles.input} />
                </View>
                <View style={styles.columnSmall}>
                  <Text style={styles.fieldLabel}>Numero</Text>
                  <TextInput value={collectorNumber} onChangeText={setCollectorNumber} placeholder="001" placeholderTextColor={colors.muted} style={styles.input} />
                </View>
              </View>
            </View>
          )}

          {selected && <CardInfoPanel data={cardData} game={currentGame} />}
          {selected && <ArtViewer visible={viewing} onClose={() => setViewing(false)} name={shownName ?? selected.name} imageUrl={printing?.imageUrl ?? selected.imageUrl} data={cardData} game={currentGame} />}

          {/* Copy details */}
          <View style={styles.formBlock}>
            <SectionLabel>LA TUA COPIA</SectionLabel>
            <View style={styles.copyRow}>
              <View>
                <Text style={styles.fieldLabel}>Quantità</Text>
                <View style={styles.stepper}>
                  <Pressable onPress={() => setQuantity((q) => Math.max(1, q - 1))} style={styles.stepperButton} accessibilityLabel="Diminuisci quantità"><Text style={styles.stepperText}>−</Text></Pressable>
                  <Text style={styles.stepperValue}>{quantity}</Text>
                  <Pressable onPress={() => setQuantity((q) => Math.min(999, q + 1))} style={styles.stepperButton} accessibilityLabel="Aumenta quantità"><Text style={styles.stepperText}>+</Text></Pressable>
                </View>
              </View>
            </View>
            <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Condizione</Text>
            <View style={styles.conditions}>
              {CONDITIONS.map((item) => (
                <Chip key={item.id} label={item.short} active={condition === item.id} color={currentGame.color} onPress={() => setCondition(item.id)} />
              ))}
            </View>
            <Text style={styles.hint}>{condition}</Text>
            <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Lingua</Text>
            <View style={styles.conditions}>
              {languagesFor(game).map((item) => (
                <Chip key={item.id} label={item.id.toUpperCase()} active={language === item.id} color={currentGame.color} onPress={() => chooseLanguage(item.id)} />
              ))}
            </View>
            <Text style={styles.hint}>
              {language ? languagesFor(game).find((item) => item.id === language)?.label ?? language.toUpperCase() : 'Scegli la lingua della tua copia'}
              {language && printing?.language && printing.language !== language ? ' · nel catalogo c’è solo un’altra lingua: immagine e dati restano quelli' : ''}
            </Text>
            {hasFinish(game) ? (
              <>
                <Text style={[styles.fieldLabel, styles.fieldSpacing]}>Finitura</Text>
                <View style={styles.conditions}>
                  <Chip label="Normale" active={!copyFoil} color={currentGame.color} onPress={() => setFoil(false)} />
                  <Chip label={game === 'pokemon' ? 'Holo / Reverse' : 'Foil'} active={copyFoil} color={currentGame.color} onPress={() => setFoil(true)} />
                </View>
                {forcedFoil !== null ? <Text style={styles.hint}>{forcedFoil ? 'Questa versione esiste solo foil.' : 'Questa versione esiste solo non foil.'}</Text> : null}
              </>
            ) : null}
          </View>

          {isEditing && groups.length > 0 && (
            <View style={styles.formBlock}>
              <SectionLabel>RACCOLTE</SectionLabel>
              <View style={styles.conditions}>
                {groups.map((group) => (
                  <Chip
                    key={group.id}
                    label={memberships.has(group.id) ? `✓ ${groupLabel(group)} · ${memberships.get(group.id)}` : groupLabel(group)}
                    active={memberships.has(group.id)}
                    color={currentGame.color}
                    onPress={() => void toggleGroup(group)}
                  />
                ))}
              </View>
              <Text style={styles.hint}>Tocca per aggiungere la carta (nella parte principale) o toglierla da tutta la raccolta. Copie e sezioni si cambiano dalla raccolta.</Text>
            </View>
          )}

          {isEditing && market && market.price !== null && (
            <View style={styles.marketPanel}>
              <Text style={styles.marketTitle}>Cardmarket</Text>
              <Text style={styles.marketMeta}>{`Trend € ${market.price.toFixed(2)}${market.note ? ` · ${market.note}` : ''}`}</Text>
            </View>
          )}

        </ScrollView>

        <View style={styles.footer}>
          <Pressable onPress={save} disabled={saving} accessibilityRole="button" style={({ pressed }) => [styles.saveButton, { backgroundColor: currentGame.color }, (saving || pressed) && styles.pressed]}>
            {saving ? <ActivityIndicator color={colors.accentInk} /> : <Text style={styles.saveButtonText}>{isWanted ? 'Ce l’ho: metti nel raccoglitore' : isEditing ? 'Salva modifiche' : wantedFor !== null ? 'Aggiungi alla raccolta' : 'Aggiungi al raccoglitore'}</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  promoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: colors.background },
  headerWrap: { paddingHorizontal: 20 },
  content: { paddingHorizontal: 20, paddingBottom: 28 },
  pressed: { opacity: 0.7 },
  gameRow: { gap: 8, paddingBottom: 18 },
  searchBlock: { marginBottom: 22 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  scanButton: { marginTop: 10 },
  searchBox: { flex: 1, minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1.5, paddingHorizontal: 14 },
  searchIcon: { color: colors.textSecondary, fontSize: 22, marginTop: -3 },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: 12 },
  clear: { color: colors.textSecondary, fontSize: 24, paddingHorizontal: 4 },
  hint: { ...type.caption, marginTop: 8 },
  extrasRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkmark: { color: colors.background, fontSize: 13, fontWeight: '900', lineHeight: 15 },
  extrasText: { ...type.caption, flex: 1 },
  results: { marginTop: 12, backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  result: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10 },
  resultDivider: { borderTopWidth: 1, borderTopColor: colors.border },
  more: { alignItems: 'center', paddingVertical: 12 },
  moreText: { fontSize: 14, fontWeight: '700' },
  resultCopy: { flex: 1, minWidth: 0 },
  resultName: { color: colors.text, fontSize: 15, fontWeight: '700' },
  resultMeta: { color: colors.textSecondary, fontSize: 12, marginTop: 3 },
  resultArrow: { fontSize: 24, fontWeight: '600' },
  attribution: { color: colors.muted, fontSize: 11, marginTop: 10 },
  selectedPanel: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, padding: 14, marginBottom: 22 },
  selectedTop: { flexDirection: 'row', gap: 14 },
  enlarge: { ...type.caption, textAlign: 'center', marginTop: 6 },
  selectedCopy: { flex: 1, minWidth: 0 },
  selectedName: { color: colors.text, fontSize: 19, fontWeight: '800', marginTop: 6 },
  selectedAlt: { color: colors.textSecondary, fontSize: 13, marginTop: 3, fontStyle: 'italic' },
  selectedMeta: { color: colors.textSecondary, fontSize: 13, marginTop: 6 },
  changeButton: { alignSelf: 'flex-start', marginTop: 'auto', paddingVertical: 8, paddingHorizontal: 12, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong },
  changeButtonText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 16 },
  fieldLabel: { ...type.label, marginBottom: 7 },
  fieldSpacing: { marginTop: 14 },
  formBlock: { marginBottom: 22 },
  input: { minHeight: 50, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, color: colors.text, fontSize: 15, marginBottom: 12 },
  twoColumns: { flexDirection: 'row', gap: 10 },
  column: { flex: 1, minWidth: 0 },
  columnSmall: { width: '34%' },
  copyRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  stepperButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  stepperText: { color: colors.text, fontSize: 22, fontWeight: '600' },
  stepperValue: { color: colors.text, fontSize: 17, fontWeight: '800', minWidth: 36, textAlign: 'center' },
  conditions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  marketPanel: { padding: 14, marginBottom: 22, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  marketTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  marketMeta: { ...type.caption, marginTop: 3 },
  footer: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  saveButton: { minHeight: 54, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  saveButtonText: { color: colors.accentInk, fontSize: 16, fontWeight: '900' },
});
