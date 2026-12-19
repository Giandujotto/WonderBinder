import { useEffect, useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Directory, File, Paths } from 'expo-file-system';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { addCard, GAMES, GameId } from '../src/db/cards';
import { scryfallProvider } from '../src/catalog/scryfall';
import { yugiohProvider } from '../src/catalog/yugioh';
import { onepieceProvider } from '../src/catalog/onepiece';
import type { CatalogCard, CatalogPrinting } from '../src/catalog/types';

const BG = '#22242A';
const PANEL = '#2C2F36';
const BORDER = '#3D4048';
const TEXT = '#E2DFD8';
const MUTED = '#A5A39F';
const ACCENT = '#B9A8D2';
const CONDITIONS = ['Near Mint', 'Excellent', 'Good', 'Played'];

export default function AddCardScreen() {
  const db = useSQLiteContext();
  const params = useLocalSearchParams<{ photoUri?: string; game?: GameId }>();
  const photoUri = typeof params.photoUri === 'string' ? params.photoUri : undefined;
  const [game, setGame] = useState<GameId>(params.game ?? 'magic');
  const [name, setName] = useState('');
  const [setNameValue, setSetName] = useState('');
  const [collectorNumber, setCollectorNumber] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [condition, setCondition] = useState('Near Mint');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogResults, setCatalogResults] = useState<CatalogCard[]>([]);
  const [selectedCatalogCard, setSelectedCatalogCard] = useState<CatalogCard | null>(null);
  const [catalogPrintings, setCatalogPrintings] = useState<CatalogPrinting[]>([]);
  const [selectedSetKey, setSelectedSetKey] = useState('');
  const [selectedPrintingId, setSelectedPrintingId] = useState('');
  const [setMenuOpen, setSetMenuOpen] = useState(false);
  const [printingMenuOpen, setPrintingMenuOpen] = useState(false);
  const [printingsLoading, setPrintingsLoading] = useState(false);
  const [printingsError, setPrintingsError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [saving, setSaving] = useState(false);
  const catalogProvider = game === 'magic' ? scryfallProvider : game === 'yugioh' ? yugiohProvider : game === 'onepiece' ? onepieceProvider : null;

  const setOptions = useMemo(() => {
    const options = new Map<string, CatalogPrinting>();
    catalogPrintings.forEach((printing) => {
      const key = printing.setId ?? printing.setCode ?? printing.setName ?? printing.externalId;
      if (!options.has(key)) options.set(key, printing);
    });
    return [...options.entries()].map(([key, printing]) => ({ key, printing }));
  }, [catalogPrintings]);
  const printingsInSet = useMemo(
    () => catalogPrintings.filter((printing) => (printing.setId ?? printing.setCode ?? printing.setName ?? printing.externalId) === selectedSetKey),
    [catalogPrintings, selectedSetKey],
  );
  const selectedPrinting = printingsInSet.find((printing) => printing.externalId === selectedPrintingId) ?? printingsInSet[0];

  useEffect(() => {
    if (!selectedCatalogCard) {
      setCatalogPrintings([]);
      setSelectedSetKey('');
      setSelectedPrintingId('');
      setPrintingsLoading(false);
      setPrintingsError('');
      return;
    }

    const controller = new AbortController();
    setPrintingsLoading(true);
    setPrintingsError('');
    const provider = selectedCatalogCard.game === 'yugioh'
      ? yugiohProvider
      : selectedCatalogCard.game === 'onepiece'
        ? onepieceProvider
        : scryfallProvider;
    provider.getPrintings(selectedCatalogCard, controller.signal).then((printings) => {
      if (controller.signal.aborted) return;
      const orderedPrintings = [...printings].sort((a, b) =>
        (b.setReleasedAt ?? '').localeCompare(a.setReleasedAt ?? ''),
      );
      const chosen = orderedPrintings.find((printing) => printing.externalId === selectedCatalogCard.externalId) ?? orderedPrintings[0];
      const chosenSetKey = chosen ? chosen.setId ?? chosen.setCode ?? chosen.setName ?? chosen.externalId : '';
      setCatalogPrintings(orderedPrintings);
      setSelectedSetKey(chosenSetKey);
      setSelectedPrintingId(chosen?.externalId ?? '');
    }).catch((error) => {
      if (controller.signal.aborted) return;
      console.warn('Card printings lookup failed', error);
      setCatalogPrintings([selectedCatalogCard]);
      setSelectedSetKey(selectedCatalogCard.setId ?? selectedCatalogCard.setCode ?? selectedCatalogCard.setName ?? selectedCatalogCard.externalId);
      setSelectedPrintingId(selectedCatalogCard.externalId);
      setPrintingsError('Non è stato possibile caricare tutte le ristampe; è disponibile quella trovata.');
    }).finally(() => {
      if (!controller.signal.aborted) setPrintingsLoading(false);
    });
    return () => controller.abort();
  }, [selectedCatalogCard]);

  useEffect(() => {
    if (game === 'magic' && selectedPrinting) {
      setSetName(selectedPrinting.setName ?? '');
      setCollectorNumber(selectedPrinting.collectorNumber ?? '');
    }
  }, [selectedPrinting]);

  useEffect(() => {
    const query = catalogQuery.trim();
    if (!catalogProvider || query.length < 2) {
      setCatalogResults([]);
      setCatalogLoading(false);
      setCatalogError('');
      return;
    }

    const controller = new AbortController();
    setCatalogResults([]);
    const timer = setTimeout(async () => {
      setCatalogLoading(true);
      setCatalogError('');
      try {
        const results = await catalogProvider.search(query, controller.signal);
        if (!controller.signal.aborted) setCatalogResults(results.slice(0, 8));
      } catch (error) {
        if (!controller.signal.aborted) {
          setCatalogResults([]);
          setCatalogError('Catalogo temporaneamente non disponibile. Puoi inserire la carta manualmente.');
          console.warn('Card catalog search failed', error);
        }
      } finally {
        if (!controller.signal.aborted) setCatalogLoading(false);
      }
    }, 650);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [catalogQuery, catalogProvider]);

  const chooseCatalogCard = (card: CatalogCard) => {
    setSelectedCatalogCard(card);
    setName(card.name);
    setCatalogPrintings([]);
    setSetMenuOpen(false);
    setPrintingMenuOpen(false);
    setCatalogQuery('');
    setCatalogResults([]);
  };

  const save = async () => {
    if (!name.trim()) {
      Alert.alert('Nome mancante', 'Inserisci il nome della carta per continuare.');
      return;
    }
    const parsedQuantity = Number.parseInt(quantity, 10);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity < 1) {
      Alert.alert('Quantità non valida', 'La quantità deve essere almeno 1.');
      return;
    }
    if (catalogProvider && selectedCatalogCard && printingsLoading) {
      Alert.alert('Attendi il catalogo', 'Sto caricando set e versioni della carta.');
      return;
    }
    setSaving(true);
    try {
      let permanentImageUri: string | null = null;
      if (photoUri) {
        const photoDirectory = new Directory(Paths.document, 'card-photos');
        if (!photoDirectory.exists) photoDirectory.create({ intermediates: true });
        const savedPhoto = new File(photoDirectory, `card-${Date.now()}.jpg`);
        await new File(photoUri).copy(savedPhoto);
        permanentImageUri = savedPhoto.uri;
      } else {
        const catalogImageUrl = catalogProvider && selectedCatalogCard
          ? selectedPrinting?.imageUrl ?? selectedCatalogCard.imageUrl
          : undefined;
        if (catalogImageUrl && Platform.OS !== 'web') {
          const photoDirectory = new Directory(Paths.document, 'card-photos');
          if (!photoDirectory.exists) photoDirectory.create({ intermediates: true });
          const extension = catalogImageUrl.split('?')[0].match(/\.(jpe?g|png|webp)$/i)?.[0] ?? '.jpg';
          const savedImage = new File(photoDirectory, `catalog-${Date.now()}${extension}`);
          try {
            await File.downloadFileAsync(catalogImageUrl, savedImage);
            permanentImageUri = savedImage.uri;
          } catch (error) {
            console.warn('Unable to cache catalog image locally', error);
            permanentImageUri = catalogImageUrl;
          }
        }
      }
      await addCard(db, {
        game,
        name: name.trim(),
        setName: (catalogProvider && selectedCatalogCard ? selectedPrinting?.setName : setNameValue)?.trim() || null,
        collectorNumber: (catalogProvider && selectedCatalogCard ? selectedPrinting?.collectorNumberLabel ?? selectedPrinting?.collectorNumber : collectorNumber)?.trim() || null,
        rarity: catalogProvider && selectedCatalogCard ? selectedPrinting?.rarity ?? null : null,
        colors: catalogProvider && selectedCatalogCard && game === 'magic' ? selectedPrinting?.colors ?? null : null,
        typeLine: catalogProvider && selectedCatalogCard ? selectedPrinting?.typeLine ?? null : null,
        quantity: parsedQuantity,
        condition,
        purchasePrice: null,
        marketValue: null,
        imageUri: permanentImageUri ?? (catalogProvider && selectedCatalogCard ? selectedPrinting?.imageUrl ?? selectedCatalogCard.imageUrl ?? null : null),
      });
      router.back();
    } catch (error) {
      console.error('Unable to save card', error);
      Alert.alert('Salvataggio non riuscito', 'La carta non è stata salvata. Riprova.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backButton}><Text style={styles.backText}>‹</Text></Pressable>
          <View style={styles.headerCopy}>
            <Text style={styles.eyebrow}>IL TUO RACCOGLITORE</Text>
            <Text style={styles.headerTitle}>Aggiungi carta</Text>
          </View>
          <View style={styles.headerIcon}><Text style={styles.headerIconText}>＋</Text></View>
        </View>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <Text style={styles.label}>GIOCO</Text>
          <View style={styles.gameGrid}>
            {GAMES.map((item) => (
              <Pressable key={item.id} onPress={() => { setGame(item.id); setCatalogQuery(''); setSelectedCatalogCard(null); setSetName(''); setCollectorNumber(''); setSetMenuOpen(false); setPrintingMenuOpen(false); }} style={[styles.gameButton, { backgroundColor: item.surface, borderColor: item.border }, game === item.id && { borderColor: item.color, borderWidth: 2 }]}>
                <Text style={[styles.gameButtonMark, { color: item.color }]}>{item.symbol}</Text>
                <Text style={[styles.gameButtonLabel, game === item.id && { color: item.color }]}>{item.label}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.label, styles.sectionLabel]}>DETTAGLI DELLA CARTA</Text>
          {catalogProvider && (
            <View style={styles.catalogSection}>
              <Text style={styles.inputLabel}>
                {game === 'magic' ? 'CERCA SU SCRYFALL · ITALIANO' : game === 'yugioh' ? 'CERCA SU YGOPRODECK · ITALIANO' : 'CERCA NEL CATALOGO ONE PIECE'}
              </Text>
              <View style={styles.catalogSearchBox}>
                <Text style={styles.catalogSearchIcon}>⌕</Text>
                <TextInput
                  value={catalogQuery}
                  onChangeText={(value) => {
                    setCatalogQuery(value);
                    setSelectedCatalogCard(null);
                  }}
                  placeholder={game === 'magic' ? 'Nome della carta in italiano o inglese…' : game === 'yugioh' ? 'Nome italiano della carta Yu-Gi-Oh!…' : 'Nome della carta One Piece…'}
                  placeholderTextColor="#929097"
                  style={styles.catalogSearchInput}
                  returnKeyType="search"
                  autoCorrect={false}
                  accessibilityLabel={game === 'magic' ? 'Cerca carte Magic su Scryfall' : game === 'yugioh' ? 'Cerca carte Yu-Gi-Oh! su YGOPRODeck' : 'Cerca carte One Piece'}
                />
                {catalogLoading && <Text style={styles.loadingMark}>···</Text>}
              </View>
              {catalogQuery.trim().length === 1 && <Text style={styles.catalogHint}>Digita almeno 2 caratteri.</Text>}
              {catalogError ? <Text style={styles.catalogError}>{catalogError}</Text> : null}
              {!catalogLoading && catalogQuery.trim().length >= 2 && !catalogError && catalogResults.length === 0 && (
                <Text style={styles.catalogHint}>Nessun risultato. Puoi comunque inserire la carta manualmente.</Text>
              )}
              {catalogResults.length > 0 && (
                <View style={styles.catalogResults}>
                  {catalogResults.map((card) => (
                    <Pressable key={card.externalId} onPress={() => chooseCatalogCard(card)} style={styles.catalogResult}>
                      {card.imageUrl ? (
                        <Image source={{ uri: card.imageUrl }} style={styles.resultImage} />
                      ) : (
                        <View style={[styles.resultImage, styles.resultImageFallback]}><Text style={styles.resultFallbackMark}>✦</Text></View>
                      )}
                      <View style={styles.resultCopy}>
                        <Text style={styles.resultName} numberOfLines={1}>{card.name}</Text>
                        <Text style={styles.resultMeta} numberOfLines={1}>{card.setName ?? GAMES.find((entry) => entry.id === game)?.label} · #{card.collectorNumber ?? '—'}</Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
              {selectedCatalogCard && (
                <Text style={styles.selectedCatalogNote}>✓ Selezionata da {game === 'magic' ? 'Scryfall' : game === 'yugioh' ? 'YGOPRODeck' : 'OPTCG API'} · controlla i dettagli prima di salvare</Text>
              )}
              <Text style={styles.catalogAttribution}>Dati e immagini: {game === 'magic' ? 'Scryfall' : game === 'yugioh' ? 'YGOPRODeck' : 'OPTCG API'}.</Text>
            </View>
          )}
          {catalogProvider && selectedCatalogCard && (
            <View style={styles.printingSection}>
              {(selectedPrinting?.imageUrl ?? selectedCatalogCard.imageUrl) && (
                <View style={styles.catalogCardArtwork}>
                  <Image source={{ uri: selectedPrinting?.imageUrl ?? selectedCatalogCard.imageUrl }} style={styles.catalogCardImage} resizeMode="contain" />
                </View>
              )}
              <Text style={styles.inputLabel}>SET DELLA CARTA</Text>
              {printingsLoading ? (
                <Text style={styles.catalogHint}>Caricamento set e ristampe…</Text>
              ) : (
                <>
                  <Pressable style={styles.dropdownButton} onPress={() => setSetMenuOpen((open) => !open)} accessibilityRole="button">
                    <Text style={styles.dropdownValue} numberOfLines={1}>{selectedPrinting?.setName ?? 'Seleziona un set'}</Text>
                    <Text style={styles.dropdownArrow}>{setMenuOpen ? '⌃' : '⌄'}</Text>
                  </Pressable>
                  {setMenuOpen && (
                    <ScrollView style={styles.dropdownOptions} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                      {setOptions.map(({ key, printing }) => (
                        <Pressable key={key} style={styles.dropdownOption} onPress={() => {
                          setSelectedSetKey(key);
                          setSelectedPrintingId(printing.externalId);
                          setSetMenuOpen(false);
                          setPrintingMenuOpen(false);
                        }}>
                          <Text style={[styles.dropdownOptionText, key === selectedSetKey && styles.dropdownOptionSelected]}>{printing.setName ?? 'Set sconosciuto'}</Text>
                          {printing.setReleasedAt ? <Text style={styles.dropdownOptionMeta}>{printing.setReleasedAt.slice(0, 4)}</Text> : null}
                        </Pressable>
                      ))}
                    </ScrollView>
                  )}
                  {printingsInSet.length > 1 && (
                    <>
                      <Text style={[styles.inputLabel, styles.printingLabel]}>VERSIONE / NUMERO</Text>
                      <Pressable style={styles.dropdownButton} onPress={() => setPrintingMenuOpen((open) => !open)} accessibilityRole="button">
                        <Text style={styles.dropdownValue} numberOfLines={1}>
                          {selectedPrinting?.collectorNumberLabel ?? `#${selectedPrinting?.collectorNumber ?? '—'}`}{selectedPrinting?.finishLabel ? ` · ${selectedPrinting.finishLabel}` : ''}
                        </Text>
                        <Text style={styles.dropdownArrow}>{printingMenuOpen ? '⌃' : '⌄'}</Text>
                      </Pressable>
                      {printingMenuOpen && (
                        <ScrollView style={styles.dropdownOptions} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                          {printingsInSet.map((printing) => (
                            <Pressable key={printing.externalId} style={styles.dropdownOption} onPress={() => {
                              setSelectedPrintingId(printing.externalId);
                              setPrintingMenuOpen(false);
                            }}>
                              <Text style={[styles.dropdownOptionText, printing.externalId === selectedPrinting?.externalId && styles.dropdownOptionSelected]}>
                                {printing.collectorNumberLabel ?? `#${printing.collectorNumber ?? '—'}`}{printing.finishLabel ? ` · ${printing.finishLabel}` : ''}
                              </Text>
                            </Pressable>
                          ))}
                        </ScrollView>
                      )}
                    </>
                  )}
                  {selectedPrinting && printingsInSet.length === 1 && (
                    <Text style={styles.derivedNumber}>Numero carta: {selectedPrinting.collectorNumberLabel ?? `#${selectedPrinting.collectorNumber ?? '—'}`}</Text>
                  )}
                </>
              )}
              {printingsError ? <Text style={styles.catalogHint}>{printingsError}</Text> : null}
            </View>
          )}
          {photoUri ? (
            <View style={styles.photoPreview}>
              <Image source={{ uri: photoUri }} style={styles.photo} resizeMode="cover" />
              <View style={styles.photoNote}><Text style={styles.photoNoteText}>FOTO ACQUISITA</Text></View>
            </View>
          ) : (
            <Pressable style={styles.photoAction} onPress={() => router.push('/camera')}>
              <Text style={styles.photoActionIcon}>⌾</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.photoActionTitle}>Aggiungi una foto</Text>
                <Text style={styles.photoActionText}>Scatta il fronte della carta con la fotocamera</Text>
              </View>
              <Text style={styles.photoActionArrow}>›</Text>
            </Pressable>
          )}

          <Text style={styles.inputLabel}>Nome carta *</Text>
          <TextInput
            value={name}
            onChangeText={(value) => {
              setName(value);
              if (selectedCatalogCard) {
                setSelectedCatalogCard(null);
                setSetName('');
                setCollectorNumber('');
              }
            }}
            placeholder={game === 'yugioh' ? 'es. Blue-Eyes White Dragon' : 'es. Black Lotus'}
            placeholderTextColor="#85858A"
            style={styles.input}
            autoCapitalize="words"
          />
          {!(catalogProvider && selectedCatalogCard) && (
            <View style={styles.twoColumns}>
              <View style={styles.column}>
                <Text style={styles.inputLabel}>Espansione / set</Text>
                <TextInput value={setNameValue} onChangeText={setSetName} placeholder="es. Alpha" placeholderTextColor="#85858A" style={styles.input} />
              </View>
              <View style={styles.columnSmall}>
                <Text style={styles.inputLabel}>N. carta</Text>
                <TextInput value={collectorNumber} onChangeText={setCollectorNumber} placeholder="001" placeholderTextColor="#85858A" style={styles.input} />
              </View>
            </View>
          )}
          <View style={styles.twoColumns}>
            <View style={styles.columnSmall}>
              <Text style={styles.inputLabel}>Quantità</Text>
              <TextInput value={quantity} onChangeText={setQuantity} keyboardType="number-pad" style={styles.input} />
            </View>
            <View style={styles.column}>
              <Text style={styles.inputLabel}>Condizione</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.conditionList}>
                {CONDITIONS.map((item) => (
                  <Pressable key={item} onPress={() => setCondition(item)} style={[styles.conditionChip, condition === item && { backgroundColor: GAMES.find((entry) => entry.id === game)?.surface, borderColor: GAMES.find((entry) => entry.id === game)?.color }]}>
                    <Text style={[styles.conditionText, condition === item && { color: GAMES.find((entry) => entry.id === game)?.color }]}>{item}</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          </View>
          <Text style={styles.privacyNote}>La collezione resta sul telefono. Per Magic, set e numero derivano dalla stampa selezionata.</Text>
        </ScrollView>
        <View style={styles.footer}>
          <Pressable onPress={save} disabled={saving} style={[styles.saveButton, saving && styles.saveButtonDisabled]}>
            <Text style={styles.saveButtonText}>{saving ? 'Salvataggio…' : 'Salva nel raccoglitore'}</Text>
            <Text style={styles.saveButtonArrow}>↗</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: BG },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 7, paddingBottom: 15 },
  backButton: { width: 40, height: 40, backgroundColor: PANEL, borderColor: BORDER, borderWidth: 1, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  backText: { color: TEXT, fontSize: 30, lineHeight: 33, marginTop: -4 },
  headerCopy: { flex: 1, marginLeft: 12 },
  eyebrow: { color: MUTED, fontSize: 8, letterSpacing: 1.5, fontWeight: '700' },
  headerTitle: { color: TEXT, fontSize: 21, fontWeight: '800', marginTop: 3 },
  headerIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: '#393442', justifyContent: 'center', alignItems: 'center' },
  headerIconText: { color: ACCENT, fontSize: 22, fontWeight: '500' },
  content: { paddingHorizontal: 20, paddingBottom: 22 },
  label: { color: MUTED, fontSize: 8, fontWeight: '800', letterSpacing: 1.5, marginBottom: 9 },
  gameGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  gameButton: { width: '48%', minHeight: 49, flexDirection: 'row', alignItems: 'center', gap: 9, backgroundColor: PANEL, borderWidth: 1, borderColor: BORDER, borderRadius: 12, paddingHorizontal: 12 },
  gameButtonMark: { fontSize: 16, width: 20, textAlign: 'center' },
  gameButtonLabel: { color: '#A8B1A2', fontSize: 11, fontWeight: '700' },
  sectionLabel: { marginTop: 23 },
  catalogSection: { marginBottom: 17, padding: 13, borderRadius: 15, backgroundColor: '#303A3A', borderWidth: 1, borderColor: '#485754' },
  catalogSearchBox: { minHeight: 44, flexDirection: 'row', alignItems: 'center', backgroundColor: '#292C32', borderRadius: 11, borderWidth: 1, borderColor: '#485754', paddingHorizontal: 10 },
  catalogSearchIcon: { color: '#9ABBB2', fontSize: 23, marginRight: 8, marginTop: -4 },
  catalogSearchInput: { flex: 1, color: TEXT, fontSize: 11, paddingVertical: 10 },
  loadingMark: { color: ACCENT, fontWeight: '900', letterSpacing: 2, paddingHorizontal: 5 },
  catalogHint: { color: MUTED, fontSize: 9, lineHeight: 14, marginTop: 8 },
  catalogError: { color: '#A13E37', fontSize: 9, lineHeight: 14, marginTop: 8 },
  catalogResults: { marginTop: 8, borderRadius: 10, borderWidth: 1, borderColor: '#485754', overflow: 'hidden', backgroundColor: '#292C32' },
  catalogResult: { minHeight: 59, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#3D4048', gap: 9 },
  resultImage: { width: 35, height: 47, borderRadius: 4, backgroundColor: '#3A3C42' },
  resultImageFallback: { alignItems: 'center', justifyContent: 'center' },
  resultFallbackMark: { color: '#9ABBB2', fontSize: 19 },
  resultCopy: { flex: 1, minWidth: 0 },
  resultName: { color: TEXT, fontSize: 10, fontWeight: '800' },
  resultMeta: { color: MUTED, fontSize: 8, marginTop: 4 },
  selectedCatalogNote: { color: '#9ABBB2', fontSize: 8, fontWeight: '700', marginTop: 8 },
  catalogAttribution: { color: MUTED, fontSize: 7, lineHeight: 10, marginTop: 8 },
  catalogCardArtwork: { alignItems: 'center', marginBottom: 13 },
  catalogCardImage: { width: 145, height: 205, borderRadius: 9, backgroundColor: '#22242A' },
  printingSection: { marginBottom: 15, padding: 12, borderRadius: 13, backgroundColor: PANEL, borderWidth: 1, borderColor: BORDER },
  dropdownButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: BORDER, borderRadius: 10, backgroundColor: '#25272D', paddingHorizontal: 11 },
  dropdownValue: { flex: 1, color: TEXT, fontSize: 10, fontWeight: '700' },
  dropdownArrow: { color: ACCENT, fontSize: 17, marginLeft: 8 },
  dropdownOptions: { marginTop: 5, maxHeight: 190, borderWidth: 1, borderColor: BORDER, borderRadius: 10, overflow: 'hidden', backgroundColor: '#25272D' },
  dropdownOption: { minHeight: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: BORDER },
  dropdownOptionText: { flex: 1, color: TEXT, fontSize: 9 },
  dropdownOptionSelected: { color: ACCENT, fontWeight: '800' },
  dropdownOptionMeta: { color: MUTED, fontSize: 8, marginLeft: 10 },
  printingLabel: { marginTop: 12 },
  derivedNumber: { color: MUTED, fontSize: 9, marginTop: 9 },
  photoAction: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#303A3A', borderWidth: 1, borderColor: '#485754', borderRadius: 14, padding: 13, marginBottom: 17 },
  photoActionIcon: { color: '#9ABBB2', fontSize: 26, width: 34, textAlign: 'center' },
  photoActionTitle: { color: TEXT, fontSize: 11, fontWeight: '700' },
  photoActionText: { color: MUTED, fontSize: 9, marginTop: 3 },
  photoActionArrow: { color: '#9ABBB2', fontSize: 22 },
  photoPreview: { height: 155, backgroundColor: PANEL, borderRadius: 14, overflow: 'hidden', marginBottom: 17 },
  photo: { width: '100%', height: '100%' },
  photoNote: { position: 'absolute', top: 9, left: 9, borderRadius: 6, backgroundColor: '#26282DE8', paddingVertical: 5, paddingHorizontal: 8 },
  photoNoteText: { color: '#9ABBB2', fontSize: 8, fontWeight: '800', letterSpacing: 0.8 },
  inputLabel: { color: '#BBB8B2', fontSize: 9, fontWeight: '700', marginBottom: 7 },
  input: { height: 45, borderWidth: 1, borderColor: BORDER, borderRadius: 11, backgroundColor: PANEL, paddingHorizontal: 12, color: TEXT, fontSize: 11, marginBottom: 14 },
  twoColumns: { flexDirection: 'row', gap: 10 },
  column: { flex: 1, minWidth: 0 },
  columnSmall: { width: '34%' },
  conditionList: { gap: 5, paddingBottom: 12 },
  conditionChip: { borderWidth: 1, borderColor: BORDER, backgroundColor: PANEL, borderRadius: 8, paddingVertical: 9, paddingHorizontal: 8 },
  conditionText: { color: MUTED, fontSize: 8, fontWeight: '700' },
  privacyNote: { color: MUTED, fontSize: 9, lineHeight: 14, marginTop: 2, marginBottom: 7 },
  footer: { paddingHorizontal: 20, paddingTop: 11, borderTopWidth: 1, borderTopColor: BORDER, backgroundColor: BG },
  saveButton: { minHeight: 50, backgroundColor: '#574D63', borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  saveButtonDisabled: { opacity: 0.65 },
  saveButtonText: { color: '#E2DFD8', fontSize: 12, fontWeight: '800' },
  saveButtonArrow: { color: '#E2DFD8', fontSize: 16, fontWeight: '800', marginLeft: 8 },
});
