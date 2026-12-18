import { useCallback, useMemo, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Alert,
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { BinderCard, GAMES, GameId, listCards, removeCard } from '../src/db/cards';

const COLORS = {
  background: '#22242A',
  surface: '#2C2F36',
  surfaceLight: '#363941',
  border: '#3D4048',
  text: '#E2DFD8',
  muted: '#A5A39F',
  accent: '#B9A8D2',
  accentDark: '#393442',
};

export default function HomeScreen() {
  const db = useSQLiteContext();
  const [cards, setCards] = useState<BinderCard[]>([]);
  const [selectedGame, setSelectedGame] = useState<GameId | 'all'>('all');
  const [query, setQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedRarity, setSelectedRarity] = useState('all');
  const [selectedExpansion, setSelectedExpansion] = useState('all');
  const [selectedColor, setSelectedColor] = useState('all');
  const [selectedType, setSelectedType] = useState('all');

  const resetFilters = () => {
    setSelectedRarity('all');
    setSelectedExpansion('all');
    setSelectedColor('all');
    setSelectedType('all');
  };

  const refreshCards = useCallback(async () => {
    setCards(await listCards(db));
  }, [db]);

  useFocusEffect(
    useCallback(() => {
      void refreshCards();
    }, [refreshCards]),
  );

  const gameCards = useMemo(
    () => cards.filter((card) => selectedGame === 'all' || card.game === selectedGame),
    [cards, selectedGame],
  );
  const facets = useMemo(() => {
    const rarities = [...new Set(gameCards.map((card) => card.rarity).filter((value): value is string => Boolean(value)))].sort();
    const expansions = [...new Set(gameCards.map((card) => card.setName).filter((value): value is string => Boolean(value)))].sort();
    const types = [...new Set(gameCards.flatMap((card) => card.typeLine?.split('—')[0].trim().split(/\s+/) ?? []))].filter(Boolean).sort();
    return { rarities, expansions, types };
  }, [gameCards]);

  const filteredCards = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return gameCards.filter((card) => {
      const matchesQuery =
        !normalizedQuery ||
        card.name.toLocaleLowerCase().includes(normalizedQuery) ||
        card.setName?.toLocaleLowerCase().includes(normalizedQuery);
      const matchesRarity = selectedRarity === 'all' || card.rarity === selectedRarity;
      const matchesExpansion = selectedExpansion === 'all' || card.setName === selectedExpansion;
      const matchesColor = selectedColor === 'all' || card.colors?.includes(selectedColor);
      const cardTypes = card.typeLine?.split('—')[0].trim().split(/\s+/) ?? [];
      const matchesType = selectedType === 'all' || cardTypes.includes(selectedType);
      return matchesQuery && matchesRarity && matchesExpansion && matchesColor && matchesType;
    });
  }, [gameCards, query, selectedRarity, selectedExpansion, selectedColor, selectedType]);

  const collectionValue = cards.reduce((sum, card) => sum + (card.marketValue ?? 0) * card.quantity, 0);
  const totalCopies = cards.reduce((sum, card) => sum + card.quantity, 0);

  const confirmRemove = (card: BinderCard) => {
    Alert.alert('Rimuovere la carta?', `“${card.name}” verrà tolta dal raccoglitore.`, [
      { text: 'Annulla', style: 'cancel' },
      {
        text: 'Rimuovi',
        style: 'destructive',
        onPress: async () => {
          await removeCard(db, card.id);
          await refreshCards();
        },
      },
    ]);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <FlatList
        data={filteredCards}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={
          <>
            <View style={styles.topBar}>
              <View style={styles.brandMark}><Text style={styles.brandSymbol}>W</Text></View>
              <View style={styles.brandCopy}>
                <Text style={styles.brandName}>WONDERBINDER</Text>
                <Text style={styles.brandCaption}>IL TUO ARCHIVIO, SEMPRE CON TE</Text>
              </View>
              <Pressable style={styles.profileButton} accessibilityLabel="Profilo">
                <Text style={styles.profileInitial}>G</Text>
              </Pressable>
            </View>

            <View style={styles.hero}>
              <View style={styles.heroGlow} />
              <View style={styles.heroCopy}>
                <Text style={styles.eyebrow}>LA TUA COLLEZIONE</Text>
                <Text style={styles.heroTitle}>Ogni carta{ '\n' }ha una storia.</Text>
                <Text style={styles.heroDescription}>Tutte le tue passioni, in un solo posto.</Text>
              </View>
              <View style={styles.heroCard}>
                <Text style={styles.heroCardTop}>WB</Text>
                <View style={styles.heroOrb}><Text style={styles.heroStar}>✦</Text></View>
                <Text style={styles.heroCardBottom}>COLLECT · KEEP · PLAY</Text>
              </View>
              <View style={styles.heroFooter}>
                <Text style={styles.heroFooterText}>RACCOGLI MOMENTI, NON SOLO CARTE</Text>
                <Text style={styles.heroFooterMark}>✦</Text>
              </View>
            </View>

            <View style={styles.statsRow}>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>CARTE</Text>
                <Text style={styles.statValue}>{totalCopies}<Text style={styles.statUnit}> copie</Text></Text>
                <Text style={styles.statHint}>{cards.length} soggett{cards.length === 1 ? 'o' : 'i'} in collezione</Text>
              </View>
              <View style={styles.statCard}>
                <Text style={styles.statLabel}>VALORE STIMATO</Text>
                <Text style={styles.statValue}>€{collectionValue.toFixed(2)}</Text>
                <Text style={styles.statHint}>basato sui valori inseriti</Text>
              </View>
            </View>

            <View style={styles.sectionHeading}>
              <View>
                <Text style={styles.sectionEyebrow}>I TUOI UNIVERSI</Text>
                <Text style={styles.sectionTitle}>Giochi</Text>
              </View>
              <Text style={styles.gameCount}>04</Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.gameList}>
              {GAMES.map((game) => {
                const count = cards.filter((card) => card.game === game.id).reduce((sum, card) => sum + card.quantity, 0);
                return (
                  <Pressable
                    key={game.id}
                    onPress={() => { setSelectedGame(selectedGame === game.id ? 'all' : game.id); resetFilters(); }}
                    style={[styles.gameTile, { backgroundColor: game.surface, borderColor: game.border }, selectedGame === game.id && { borderColor: game.color, borderWidth: 2 }]}
                  >
                    <View style={[styles.gameIcon, { backgroundColor: `${game.color}20` }]}>
                      <Text style={[styles.gameSymbol, { color: game.color }]}>{game.symbol}</Text>
                    </View>
                    <Text style={styles.gameLabel}>{game.label}</Text>
                    <Text style={styles.gameMeta}>{count} carte</Text>
                    <View style={[styles.gameDot, { backgroundColor: game.color }]} />
                  </Pressable>
                );
              })}
            </ScrollView>

            <View style={styles.collectionHeading}>
              <View>
                <Text style={styles.sectionEyebrow}>TUTTO SOTTO CONTROLLO</Text>
                <Text style={styles.sectionTitle}>Raccoglitore</Text>
              </View>
              <Pressable style={styles.addButton} onPress={() => router.push('/add-card')}>
                <Text style={styles.addButtonText}>＋  Aggiungi</Text>
              </Pressable>
            </View>

            <View style={styles.searchBox}>
              <Text style={styles.searchIcon}>⌕</Text>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Cerca una carta o un set"
                placeholderTextColor={COLORS.muted}
                style={styles.searchInput}
                returnKeyType="search"
                accessibilityLabel="Cerca nella collezione"
              />
              {query.length > 0 && <Pressable onPress={() => setQuery('')}><Text style={styles.clearSearch}>×</Text></Pressable>}
            </View>
            <View style={styles.filterLine}>
              <Pressable onPress={() => { setSelectedGame('all'); resetFilters(); }} style={[styles.filterChip, selectedGame === 'all' && styles.filterChipSelected]}>
                <Text style={[styles.filterText, selectedGame === 'all' && styles.filterTextSelected]}>Tutte</Text>
              </Pressable>
              {GAMES.map((game) => (
                <Pressable key={game.id} onPress={() => { setSelectedGame(selectedGame === game.id ? 'all' : game.id); resetFilters(); }} style={[styles.filterChip, selectedGame === game.id && styles.filterChipSelected]}>
                  <Text style={[styles.filterText, selectedGame === game.id && styles.filterTextSelected]}>{game.shortLabel}</Text>
                </Pressable>
              ))}
              <Text style={styles.resultCount}>{filteredCards.length} risultati</Text>
            </View>
            {(selectedGame === 'magic' || facets.rarities.length > 0 || facets.expansions.length > 0) && (
              <View style={styles.facetsPanel}>
                <FilterRow label="RARITÀ" selected={selectedRarity} onSelect={setSelectedRarity} options={facets.rarities.map((value) => ({ value, label: value }))} />
                <FilterRow label="ESPANSIONE" selected={selectedExpansion} onSelect={setSelectedExpansion} options={facets.expansions.map((value) => ({ value, label: value }))} />
                {selectedGame === 'magic' && (
                  <>
                    <FilterRow label="COLORE" selected={selectedColor} onSelect={setSelectedColor} options={[
                      { value: 'W', label: 'Bianco' }, { value: 'U', label: 'Blu' }, { value: 'B', label: 'Nero' },
                      { value: 'R', label: 'Rosso' }, { value: 'G', label: 'Verde' },
                    ]} />
                    <FilterRow label="TIPO" selected={selectedType} onSelect={setSelectedType} options={facets.types.map((value) => ({ value, label: value }))} />
                  </>
                )}
              </View>
            )}
            <View style={styles.viewControls}>
              <Text style={styles.viewCaption}>VISUALIZZAZIONE</Text>
              <View style={styles.viewToggle}>
                <Pressable onPress={() => setViewMode('grid')} style={[styles.viewButton, viewMode === 'grid' && styles.viewButtonActive]} accessibilityLabel="Vista a griglia">
                  <Text style={[styles.viewButtonText, viewMode === 'grid' && styles.viewButtonTextActive]}>▦  Griglia</Text>
                </Pressable>
                <Pressable onPress={() => setViewMode('list')} style={[styles.viewButton, viewMode === 'list' && styles.viewButtonActive]} accessibilityLabel="Vista elenco">
                  <Text style={[styles.viewButtonText, viewMode === 'list' && styles.viewButtonTextActive]}>☷  Elenco</Text>
                </Pressable>
              </View>
            </View>
          </>
        }
        key={viewMode}
        numColumns={viewMode === 'grid' ? 4 : 1}
        columnWrapperStyle={viewMode === 'grid' ? styles.cardRow : undefined}
        renderItem={({ item }) => <CardTile card={item} viewMode={viewMode} onLongPress={() => confirmRemove(item)} />}
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <View style={styles.emptyArtwork}>
              <View style={styles.emptyCardBack}><Text style={styles.emptyMark}>✦</Text></View>
              <View style={styles.emptySparkle}><Text style={styles.emptySparkleText}>✧</Text></View>
            </View>
            <Text style={styles.emptyTitle}>{query ? 'Nessun risultato' : 'Il raccoglitore è pronto.'}</Text>
            <Text style={styles.emptyText}>
              {query ? 'Prova con un altro nome o set.' : 'La tua prossima carta preferita potrebbe essere la prima. Aggiungila manualmente o scattale una foto.'}
            </Text>
            {!query && (
              <View style={styles.emptyActions}>
                <Pressable style={styles.emptyPrimary} onPress={() => router.push('/add-card')}>
                  <Text style={styles.emptyPrimaryText}>＋  Aggiungi carta</Text>
                </Pressable>
                <Pressable style={styles.scanLink} onPress={() => router.push('/camera')}>
                  <Text style={styles.scanLinkText}>⌾  Scansiona una carta</Text>
                </Pressable>
              </View>
            )}
          </View>
        }
        ListFooterComponent={cards.length > 0 ? <Text style={styles.listHint}>Tieni premuta una carta per rimuoverla.</Text> : <View style={{ height: 34 }} />}
      />
      <View style={styles.bottomBar}>
        <View style={styles.bottomItemActive}><Text style={styles.bottomGlyph}>▦</Text><Text style={styles.bottomLabelActive}>Raccolta</Text></View>
        <Pressable style={styles.bottomItem} onPress={() => router.push('/camera')}><Text style={styles.bottomGlyph}>⌾</Text><Text style={styles.bottomLabel}>Scansiona</Text></Pressable>
        <Pressable style={styles.bottomItem} onPress={() => router.push('/add-card')}><Text style={styles.bottomGlyph}>＋</Text><Text style={styles.bottomLabel}>Aggiungi</Text></Pressable>
      </View>
    </SafeAreaView>
  );
}

function FilterRow({
  label,
  selected,
  onSelect,
  options,
}: {
  label: string;
  selected: string;
  onSelect: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <View style={styles.facetRow}>
      <Text style={styles.facetLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.facetOptions}>
        {[{ value: 'all', label: 'Tutte' }, ...options].map((option) => (
          <Pressable key={option.value} onPress={() => onSelect(option.value)} style={[styles.facetChip, selected === option.value && styles.facetChipActive]}>
            <Text style={[styles.facetChipText, selected === option.value && styles.facetChipTextActive]}>{option.label}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

function CardTile({ card, viewMode, onLongPress }: { card: BinderCard; viewMode: 'grid' | 'list'; onLongPress: () => void }) {
  const game = GAMES.find((entry) => entry.id === card.game)!;
  if (viewMode === 'list') {
    return (
      <Pressable style={styles.listCard} onLongPress={onLongPress} delayLongPress={450}>
        <View style={[styles.listImageFrame, { backgroundColor: game.surface }]}>
          {card.imageUri ? <Image source={{ uri: card.imageUri }} style={styles.listImage} resizeMode="contain" /> : <Text style={[styles.listFallback, { color: game.color }]}>{game.symbol}</Text>}
        </View>
        <View style={styles.listCopy}>
          <View style={styles.listTitleLine}>
            <Text style={styles.listCardName} numberOfLines={1}>{card.name}</Text>
            <Text style={[styles.listGameTag, { color: game.color }]}>{game.shortLabel}</Text>
          </View>
          <Text style={styles.listMeta} numberOfLines={1}>{card.setName || 'Set non indicato'}{card.collectorNumber ? ` · ${card.collectorNumber}` : ''}</Text>
          <Text style={styles.listMeta} numberOfLines={1}>{[card.rarity, card.typeLine].filter(Boolean).join(' · ') || card.condition}</Text>
          {card.game === 'magic' && card.colors?.length ? <Text style={styles.listMeta}>Colori: {card.colors.join(' · ')}</Text> : null}
        </View>
        <View style={styles.listQuantity}><Text style={styles.listQuantityText}>×{card.quantity}</Text></View>
      </Pressable>
    );
  }
  return (
    <Pressable style={styles.cardTile} onLongPress={onLongPress} delayLongPress={450}>
      <View style={[styles.cardImage, { backgroundColor: game.surface }]}>
        {card.imageUri ? (
          <Image source={{ uri: card.imageUri }} style={styles.cardPhoto} resizeMode="contain" />
        ) : (
          <>
            <View style={[styles.cardImageOrb, { borderColor: game.border }]} />
            <Text style={[styles.cardImageSymbol, { color: game.color }]}>{game.symbol}</Text>
            <Text style={styles.cardImageGame}>{game.shortLabel}</Text>
          </>
        )}
        <View style={styles.cardGameBadge}><Text style={[styles.cardGameBadgeText, { color: game.color }]}>{game.shortLabel}</Text></View>
        <View style={styles.quantityBadge}><Text style={styles.quantityText}>×{card.quantity}</Text></View>
      </View>
      <Text style={styles.cardName} numberOfLines={1}>{card.name}</Text>
      <Text style={styles.cardMeta} numberOfLines={1}>{card.setName || game.label}{card.collectorNumber ? ` · ${card.collectorNumber}` : ''}</Text>
      <Text style={styles.cardFacet} numberOfLines={1}>{card.rarity ?? card.condition}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  listContent: { paddingHorizontal: 20, paddingBottom: 16 },
  topBar: { flexDirection: 'row', alignItems: 'center', paddingTop: 9, paddingBottom: 22 },
  brandMark: { width: 40, height: 40, borderRadius: 14, backgroundColor: '#574D63', justifyContent: 'center', alignItems: 'center' },
  brandSymbol: { color: '#E2DFD8', fontSize: 22, fontWeight: '900', fontStyle: 'italic' },
  brandCopy: { marginLeft: 11, flex: 1 },
  brandName: { color: COLORS.text, fontSize: 13, fontWeight: '900', letterSpacing: 2.1 },
  brandCaption: { color: COLORS.muted, fontSize: 8, letterSpacing: 1.2, marginTop: 3 },
  profileButton: { width: 38, height: 38, borderRadius: 19, backgroundColor: COLORS.surfaceLight, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center' },
  profileInitial: { color: COLORS.accent, fontSize: 14, fontWeight: '700' },
  hero: { minHeight: 208, backgroundColor: '#373440', borderRadius: 24, padding: 21, overflow: 'hidden', position: 'relative', borderWidth: 1, borderColor: '#504B59' },
  heroGlow: { position: 'absolute', width: 205, height: 205, borderRadius: 105, right: -52, top: -72, backgroundColor: '#C4B5D722' },
  heroCopy: { zIndex: 1, maxWidth: '66%' },
  eyebrow: { color: '#C8B9D8', fontSize: 9, fontWeight: '800', letterSpacing: 1.6 },
  heroTitle: { color: COLORS.text, fontSize: 28, lineHeight: 31, fontWeight: '800', marginTop: 10, letterSpacing: -0.5 },
  heroDescription: { color: '#B2AFB7', fontSize: 11, marginTop: 8 },
  heroCard: { position: 'absolute', width: 92, height: 130, right: 24, top: 26, borderRadius: 11, borderWidth: 1, borderColor: '#B9A8D266', backgroundColor: '#403B49', transform: [{ rotate: '8deg' }], alignItems: 'center', justifyContent: 'space-between', paddingVertical: 11 },
  heroCardTop: { color: '#D3C9DF', fontSize: 9, letterSpacing: 2, fontWeight: '800' },
  heroOrb: { width: 53, height: 53, borderRadius: 27, borderWidth: 1, borderColor: '#B9A8D277', justifyContent: 'center', alignItems: 'center', backgroundColor: '#B9A8D21A' },
  heroStar: { color: '#C8B9D8', fontSize: 28 },
  heroCardBottom: { color: '#AAA3B3', fontSize: 5, letterSpacing: 1.1 },
  heroFooter: { position: 'absolute', bottom: 17, left: 21, right: 21, paddingTop: 12, borderTopWidth: 1, borderTopColor: '#FFFFFF1A', flexDirection: 'row', justifyContent: 'space-between' },
  heroFooterText: { color: '#AAA7AF', fontSize: 7, letterSpacing: 1.2 },
  heroFooterMark: { color: COLORS.accent, fontSize: 10 },
  statsRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  statCard: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 17, borderWidth: 1, borderColor: COLORS.border, paddingVertical: 14, paddingHorizontal: 15 },
  statLabel: { color: COLORS.muted, fontSize: 8, letterSpacing: 1.3, fontWeight: '700' },
  statValue: { color: COLORS.text, fontSize: 23, fontWeight: '800', marginTop: 6 },
  statUnit: { color: COLORS.muted, fontSize: 11, fontWeight: '500' },
  statHint: { color: COLORS.muted, fontSize: 9, marginTop: 2 },
  sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 27, marginBottom: 12 },
  sectionEyebrow: { color: COLORS.muted, fontSize: 8, fontWeight: '700', letterSpacing: 1.5 },
  sectionTitle: { color: COLORS.text, fontSize: 21, fontWeight: '800', marginTop: 3, letterSpacing: -0.4 },
  gameCount: { color: '#586151', fontSize: 13, fontWeight: '800', letterSpacing: 1.5, paddingBottom: 4 },
  gameList: { gap: 9, paddingBottom: 1 },
  gameTile: { width: 119, height: 118, padding: 12, borderRadius: 17, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, justifyContent: 'space-between', overflow: 'hidden' },
  gameTileActive: { borderColor: COLORS.accent, backgroundColor: '#393442' },
  gameIcon: { width: 28, height: 28, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  gameSymbol: { fontSize: 18, fontWeight: '700' },
  gameLabel: { color: COLORS.text, fontSize: 11, fontWeight: '700', marginTop: 8 },
  gameMeta: { color: COLORS.muted, fontSize: 9, marginTop: 2 },
  gameDot: { position: 'absolute', right: 12, top: 19, width: 5, height: 5, borderRadius: 3 },
  collectionHeading: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 27, marginBottom: 12 },
  addButton: { backgroundColor: '#574D63', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 2 },
  addButtonText: { color: '#E2DFD8', fontSize: 11, fontWeight: '800' },
  searchBox: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 13, backgroundColor: COLORS.surface, borderRadius: 13, borderWidth: 1, borderColor: COLORS.border },
  searchIcon: { color: COLORS.muted, fontSize: 24, transform: [{ rotate: '-20deg' }], marginRight: 9, marginTop: -4 },
  searchInput: { flex: 1, color: COLORS.text, fontSize: 12, paddingVertical: 10 },
  clearSearch: { color: COLORS.muted, fontSize: 21, paddingHorizontal: 3 },
  filterLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, marginBottom: 12 },
  filterChip: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface },
  filterChipSelected: { backgroundColor: COLORS.accentDark, borderColor: '#665B73' },
  filterText: { color: COLORS.muted, fontSize: 8, fontWeight: '800' },
  filterTextSelected: { color: COLORS.accent },
  resultCount: { marginLeft: 'auto', color: COLORS.muted, fontSize: 9 },
  facetsPanel: { gap: 8, paddingVertical: 10, paddingHorizontal: 10, backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 13, marginBottom: 11 },
  facetRow: { flexDirection: 'row', alignItems: 'center', minHeight: 27, gap: 8 },
  facetLabel: { width: 69, color: COLORS.muted, fontSize: 7, letterSpacing: 0.8, fontWeight: '900' },
  facetOptions: { alignItems: 'center', gap: 5, paddingRight: 4 },
  facetChip: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#25272D' },
  facetChipActive: { backgroundColor: COLORS.accentDark, borderColor: '#665B73' },
  facetChipText: { color: COLORS.muted, fontSize: 8, fontWeight: '700' },
  facetChipTextActive: { color: COLORS.accent },
  viewControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 11 },
  viewCaption: { color: COLORS.muted, fontSize: 7, letterSpacing: 1, fontWeight: '800' },
  viewToggle: { flexDirection: 'row', padding: 3, borderRadius: 9, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border },
  viewButton: { paddingVertical: 6, paddingHorizontal: 9, borderRadius: 7 },
  viewButtonActive: { backgroundColor: COLORS.accentDark },
  viewButtonText: { color: COLORS.muted, fontSize: 8, fontWeight: '700' },
  viewButtonTextActive: { color: COLORS.accent },
  cardRow: { gap: 6, marginBottom: 9 },
  cardTile: { flex: 1, minWidth: 0, padding: 4, backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 11, shadowColor: '#101116', shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 1 },
  cardImage: { width: '100%', aspectRatio: 0.714, borderRadius: 7, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' },
  cardPhoto: { width: '100%', height: '100%' },
  cardImageOrb: { position: 'absolute', width: 82, height: 82, borderRadius: 41, borderWidth: 1 },
  cardImageSymbol: { fontSize: 43, opacity: 0.9 },
  cardImageGame: { position: 'absolute', bottom: 13, color: '#FFFFFF55', fontSize: 8, letterSpacing: 2, fontWeight: '800' },
  cardGameBadge: { position: 'absolute', top: 4, left: 4, paddingHorizontal: 4, paddingVertical: 3, borderRadius: 5, backgroundColor: '#26282DE8' },
  cardGameBadgeText: { fontSize: 6, fontWeight: '900', letterSpacing: 0.3 },
  quantityBadge: { position: 'absolute', top: 4, right: 4, paddingHorizontal: 4, paddingVertical: 3, borderRadius: 5, backgroundColor: '#26282DE8' },
  quantityText: { color: COLORS.text, fontSize: 6, fontWeight: '700' },
  cardName: { color: COLORS.text, fontSize: 9, lineHeight: 11, fontWeight: '700', marginTop: 5 },
  cardMeta: { color: COLORS.muted, fontSize: 6, marginTop: 2 },
  cardFacet: { color: '#AAB59F', fontSize: 6, marginTop: 3 },
  listCard: { flexDirection: 'row', alignItems: 'center', minHeight: 83, padding: 9, gap: 11, backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 13, marginBottom: 8 },
  listImageFrame: { width: 52, height: 69, borderRadius: 7, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' },
  listImage: { width: '100%', height: '100%' },
  listFallback: { fontSize: 26 },
  listCopy: { flex: 1, minWidth: 0, gap: 4 },
  listTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  listCardName: { flex: 1, color: COLORS.text, fontSize: 12, fontWeight: '800' },
  listGameTag: { fontSize: 7, fontWeight: '900' },
  listMeta: { color: COLORS.muted, fontSize: 8 },
  listQuantity: { minWidth: 28, paddingHorizontal: 6, paddingVertical: 5, backgroundColor: '#26282D', borderRadius: 7, alignItems: 'center' },
  listQuantityText: { color: COLORS.text, fontSize: 8, fontWeight: '800' },
  emptyState: { alignItems: 'center', paddingTop: 12, paddingBottom: 32, paddingHorizontal: 14 },
  emptyArtwork: { width: 94, height: 87, justifyContent: 'center', alignItems: 'center', marginBottom: 13 },
  emptyCardBack: { width: 54, height: 73, borderRadius: 9, backgroundColor: '#373440', borderWidth: 1, borderColor: '#665B73', transform: [{ rotate: '-8deg' }], alignItems: 'center', justifyContent: 'center' },
  emptyMark: { color: COLORS.accent, fontSize: 30 },
  emptySparkle: { position: 'absolute', top: 0, right: 6 },
  emptySparkleText: { color: '#D29B91', fontSize: 22 },
  emptyTitle: { color: COLORS.text, fontSize: 16, fontWeight: '800', textAlign: 'center' },
  emptyText: { color: COLORS.muted, fontSize: 11, lineHeight: 17, textAlign: 'center', marginTop: 7, maxWidth: 280 },
  emptyActions: { width: '100%', alignItems: 'center', marginTop: 17, gap: 13 },
  emptyPrimary: { backgroundColor: '#574D63', borderRadius: 12, paddingVertical: 12, paddingHorizontal: 18 },
  emptyPrimaryText: { color: '#E2DFD8', fontSize: 11, fontWeight: '800' },
  scanLink: { paddingVertical: 5 },
  scanLinkText: { color: COLORS.accent, fontSize: 11, fontWeight: '700' },
  listHint: { color: COLORS.muted, textAlign: 'center', fontSize: 9, marginTop: 2, marginBottom: 13 },
  bottomBar: { flexDirection: 'row', backgroundColor: '#292B31', borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 9, paddingBottom: 11, paddingHorizontal: 16, justifyContent: 'space-around' },
  bottomItem: { alignItems: 'center', minWidth: 68, gap: 3 },
  bottomItemActive: { alignItems: 'center', minWidth: 68, gap: 3 },
  bottomGlyph: { color: COLORS.accent, fontSize: 19, height: 21 },
  bottomLabel: { color: COLORS.muted, fontSize: 8 },
  bottomLabelActive: { color: COLORS.accent, fontSize: 8, fontWeight: '700' },
});
