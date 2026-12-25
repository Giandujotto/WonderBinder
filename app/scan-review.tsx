import { foldedPromoSets, promoVersions, regularVersion } from '../src/catalog/promos';
import { finishWithoutLanguage, hasFinish, onlyFoil, printingInLanguage, versionKeyOf, versionsOf } from '../src/catalog/versions';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction, notify, offerAction } from '../src/dialogs';
import { addOrMergeCard, CONDITIONS, getGame, languagesFor, type GameId } from '../src/db/cards';
import { useCatalogProviders } from '../src/catalog';
import { catalogFields, catalogImage } from '../src/catalog/save';
import type { CatalogPrinting } from '../src/catalog/types';
import { CardArt, Chip, ScanButton, ScreenHeader, SectionLabel } from '../src/components/ui';
import { Dropdown } from '../src/components/Dropdown';
import { SetSymbol } from '../src/components/SetSymbol';
import { codeBeside, codeOfSet, useSetMarks, withCode, type SetMarks } from '../src/catalog/setMarks';
import { clearScannedCards, peekScannedCards, setScannedCards, type ScannedCard } from '../src/scanner/session';
import { colors, radius, type } from '../src/theme';

/** One scanned card as the user is about to save it. */
type ReviewItem = {
  key: string;
  printing: CatalogPrinting;
  via: 'code' | 'name';
  printings: CatalogPrinting[] | null;
  quantity: number;
  condition: string;
  language: string | null;
  foil: boolean;
  /** Other versions look the same to the scanner: asks to check until one is chosen. */
  checkVersion: boolean;
};

const setKeyOf = (printing: CatalogPrinting) => printing.setId ?? printing.setCode ?? printing.setName ?? printing.externalId;
const numberOf = (printing: CatalogPrinting) => printing.collectorNumberLabel ?? printing.collectorNumber ?? '';

/** "Kamigawa: Neon Dynasty (NEO)", the code only when the number does not already carry it. */
const setLine = (printing: CatalogPrinting, marks: SetMarks) => {
  const code = codeBeside(codeOfSet(marks, printing), numberOf(printing));
  return printing.setName ? withCode(printing.setName, code) : printing.setCode ?? 'Set sconosciuto';
};

/** What tells this version from the others: number, language, rarity, variant or promo. */
function versionLine(printing: CatalogPrinting, language: string | null) {
  const number = numberOf(printing);
  const variant = finishWithoutLanguage(printing).split(' · ').filter((part) => !/^(Normale|Foil|Etched)(\/|$)/.test(part));
  const parts = [number && /^\d/.test(number) ? `#${number}` : number, language?.toUpperCase(), printing.rarity, ...variant];
  return [...new Set(parts.filter(Boolean))].join(' · ');
}

const CHECK_VERSION_TEXT: Record<GameId, string> = {
  magic: 'Più versioni in questo set: tocca e controlla il numero',
  yugioh: 'Più rarità in questo set: tocca e scegli quella giusta',
  onepiece: 'Ha più versioni: tocca per controllare',
  pokemon: 'Stesso numero in più set: tocca e controlla il set',
  lorcana: 'Set non letto: tocca e controlla',
  riftbound: 'Ha più versioni: tocca per controllare',
};

function toReviewItem(item: ScannedCard): ReviewItem {
  return {
    key: item.key,
    printing: item.card,
    via: item.via,
    printings: null,
    quantity: item.quantity,
    condition: item.condition ?? 'Near Mint',
    language: item.language !== undefined ? item.language : item.card.language ?? null,
    foil: item.foil ?? false,
    checkVersion: item.checkVersion ?? false,
  };
}

export default function ScanReviewScreen() {
  const db = useSQLiteContext();
  const providers = useCatalogProviders();
  const params = useLocalSearchParams<{ game?: string }>();
  const [scanned] = useState(() => peekScannedCards());
  const game: GameId = scanned?.game ?? getGame(params.game).id;
  const [items, setItems] = useState<ReviewItem[]>(() => (scanned?.cards ?? []).map(toReviewItem));
  useEffect(() => clearScannedCards(), []);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [openMenu, setOpenMenu] = useState<'set' | 'printing' | null>(null);
  const [saving, setSaving] = useState(false);

  const currentGame = getGame(game);
  const provider = providers[game];

  const update = (key: string, change: (item: ReviewItem) => Partial<ReviewItem>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change(item) } : item)));

  // Sets and versions load when a card is opened for correction.
  const open = items.find((item) => item.key === expanded);
  useEffect(() => {
    if (!open || open.printings) return;
    const controller = new AbortController();
    provider.getPrintings(open.printing, controller.signal)
      .then((found) => update(open.key, () => ({ printings: found.length ? found : [open.printing] })))
      .catch(() => {
        // Closed while loading: the versions are asked again when the card is reopened.
        if (!controller.signal.aborted) update(open.key, () => ({ printings: [open.printing] }));
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when another card is opened.
  }, [expanded, open?.printings, provider]);

  /** Promo sets ("PNEO") are chosen from the promo row of their main set, not listed as sets. */
  const setMarks = useSetMarks(game);
  const iconOf = (option: CatalogPrinting) => setMarks.get(option.setName ?? '')?.icon;
  const foldedSets = useMemo(() => foldedPromoSets(open?.printings ?? []), [open?.printings]);
  const setOptions = useMemo(() => {
    const options = new Map<string, CatalogPrinting>();
    for (const printing of open?.printings ?? []) {
      if (foldedSets.has(printing.setCode?.toUpperCase() ?? '')) continue;
      if (!options.has(setKeyOf(printing))) options.set(setKeyOf(printing), printing);
    }
    return [...options.entries()];
  }, [open?.printings, foldedSets]);

  /** The finish saved for a card: a printing made in one finish only (prerelease promos are foil) decides it. */
  const foilOf = (item: ReviewItem) => (game === 'magic' ? onlyFoil(item.printing) ?? item.foil : item.foil);

  const applyConditionToAll = (condition: string) => setItems((current) => current.map((item) => ({ ...item, condition })));

  const totalCopies = items.reduce((sum, item) => sum + item.quantity, 0);

  /** Leaving would lose the cards of the list: asks first, like the scanner. */
  const leave = useCallback(() => {
    if (saving) return;
    const goBack = () => (router.canGoBack() ? router.back() : router.replace({ pathname: '/binder', params: { game } }));
    if (!totalCopies) { goBack(); return; }
    confirmAction(
      'Uscire senza salvare?',
      totalCopies === 1 ? 'La carta scansionata andrà persa.' : `Le ${totalCopies} carte scansionate andranno perse.`,
      'Esci',
      goBack,
    );
  }, [saving, totalCopies, game]);
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { leave(); return true; });
    return () => subscription.remove();
  }, [leave]);

  /** Back to the scanner with this list, corrections included. */
  const scanMore = () => {
    setScannedCards(game, items.map((item) => ({
      key: item.key, card: item.printing, via: item.via, quantity: item.quantity,
      condition: item.condition, language: item.language, foil: item.foil, checkVersion: item.checkVersion,
    })));
    router.replace({ pathname: '/camera', params: { game } });
  };

  /** Cards whose set, version or rarity was never confirmed. */
  const unsure = items.filter((item) => item.via === 'name' || item.checkVersion).length;
  const confirmSave = () => {
    if (!unsure) return void save();
    offerAction(
      unsure === 1 ? 'Una carta è da controllare' : `${unsure} carte sono da controllare`,
      `Set, versione o rarità potrebbero non essere quelli giusti, e con loro il prezzo. Le trovi segnalate nell’elenco.`,
      'Inserisci comunque',
      () => void save(),
    );
  };

  const save = async () => {
    if (!items.length) return;
    setSaving(true);
    let saved = 0;
    try {
      for (const item of items) {
        let chosen = item.printing;
        if (provider.resolve) chosen = await provider.resolve(chosen).catch(() => chosen);
        const fields = catalogFields(game, provider, chosen);
        await addOrMergeCard(db, {
          ...fields,
          language: item.language ?? fields.language,
          quantity: item.quantity,
          condition: item.condition,
          foil: hasFinish(game) && foilOf(item),
          purchasePrice: null,
         
          imageUri: await catalogImage(chosen),
        });
        saved += 1;
      }
      // Back to the binder underneath (opened from the binder or from "Aggiungi carta"), not a new one on top.
      router.dismissTo({ pathname: '/binder', params: { game } });
    } catch (error) {
      console.error('Unable to save scanned cards', error);
      notify('Salvataggio non completo', `${saved} di ${items.length} carte sono state salvate. Riprova per le altre.`);
      setItems((current) => current.slice(saved));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.headerWrap}>
        <ScreenHeader eyebrow={`SCANSIONE · ${currentGame.label.toUpperCase()}`} title="Controlla le carte" onBack={leave} />
      </View>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {items.length === 0 ? (
          <View style={styles.empty}>
            <Text style={type.heading}>Nessuna carta da inserire</Text>
            <Text style={[type.body, styles.center]}>Torna allo scanner e inquadra le carte una alla volta.</Text>
            <ScanButton label="Apri lo scanner" color={currentGame.color} onPress={() => router.replace({ pathname: '/camera', params: { game } })} />
          </View>
        ) : (
          <>
            <Text style={styles.intro}>Tocca una carta per correggere set, versione, lingua o condizione. Toglila con × se è sbagliata.</Text>
            <SectionLabel>CONDIZIONE PER TUTTE</SectionLabel>
            <View style={styles.chips}>
              {CONDITIONS.map((condition) => (
                <Chip key={condition.id} label={condition.short} active={items.every((item) => item.condition === condition.id)} color={currentGame.color} onPress={() => applyConditionToAll(condition.id)} />
              ))}
            </View>

            {items.map((item) => {
              const isOpen = item.key === expanded;
              const inSet = (item.printings ?? []).filter((p) => setKeyOf(p) === setKeyOf(item.printing));
              const promos = promoVersions(item.printings ?? [], item.printing);
              const regular = regularVersion(item.printings ?? [], item.printing, item.language);
              // Only the open card has its printings loaded: the folded promo sets are the open card's.
              const foldedPromo = Boolean(isOpen && regular && foldedSets.has(item.printing.setCode?.toUpperCase() ?? ''));
              const shownSet = foldedPromo && regular ? regular : item.printing;
              const versions = versionsOf(inSet);
              const version = versions.find((v) => v.key === versionKeyOf(item.printing));
              const foil = foilOf(item);
              const forcedFoil = game === 'magic' ? onlyFoil(item.printing) : null;
              return (
                <View key={item.key} style={[styles.item, item.via === 'name' && styles.itemUnsure, isOpen && { borderColor: currentGame.border }]}>
                  <Pressable onPress={() => { setExpanded(isOpen ? null : item.key); setOpenMenu(null); }} style={styles.itemTop} accessibilityRole="button">
                    <CardArt uri={item.printing.thumbnailUrl ?? item.printing.imageUrl} game={currentGame} width={76} />
                    <View style={styles.itemCopy}>
                      <Text style={styles.itemName}>{item.printing.nameIt ?? item.printing.name}</Text>
                      <View style={styles.setRow}>
                        <SetSymbol uri={iconOf(item.printing)} />
                        <Text style={[styles.itemSet, styles.setText]}>{setLine(item.printing, setMarks)}</Text>
                      </View>
                      <Text style={styles.itemMeta}>{versionLine(item.printing, item.language)}</Text>
                      {item.via === 'name' && <Text style={styles.unsure}>{game === 'yugioh' ? 'Letta dal nome: tocca e scegli set e rarità' : 'Letta dal nome: tocca e scegli il set giusto'}</Text>}
                      {item.via === 'code' && item.checkVersion && <Text style={[styles.check, { color: currentGame.color }]}>{CHECK_VERSION_TEXT[game]}</Text>}
                      <View style={styles.itemBottom}>
                        <Text style={styles.itemMeta}>{[CONDITIONS.find((c) => c.id === item.condition)?.short, foil ? 'Foil' : null].filter(Boolean).join(' · ')}</Text>
                        <View style={styles.stepper}>
                          <Pressable onPress={() => update(item.key, (i) => ({ quantity: Math.max(1, i.quantity - 1) }))} style={styles.stepperButton} accessibilityLabel="Togli una copia"><Text style={styles.stepperText}>−</Text></Pressable>
                          <Text style={styles.stepperValue}>{item.quantity}</Text>
                          <Pressable onPress={() => update(item.key, (i) => ({ quantity: Math.min(999, i.quantity + 1) }))} style={styles.stepperButton} accessibilityLabel="Aggiungi una copia"><Text style={styles.stepperText}>+</Text></Pressable>
                        </View>
                      </View>
                    </View>
                    <Pressable onPress={() => setItems((current) => current.filter((i) => i.key !== item.key))} hitSlop={8} accessibilityLabel="Togli dalla lista">
                      <Text style={styles.remove}>×</Text>
                    </Pressable>
                  </Pressable>

                  {isOpen && (
                    <View style={styles.editor}>
                      {!item.printings ? (
                        <View style={styles.loadingRow}><ActivityIndicator color={currentGame.color} /><Text style={type.caption}>Carico set e versioni…</Text></View>
                      ) : (
                        <>
                          <Text style={styles.fieldLabel}>Set</Text>
                          <Dropdown
                            value={withCode(shownSet.setName ?? 'Set sconosciuto', codeOfSet(setMarks, shownSet))}
                            icon={iconOf(shownSet)}
                            meta={shownSet.setReleasedAt?.slice(0, 4)}
                            open={openMenu === 'set'}
                            onToggle={() => setOpenMenu(openMenu === 'set' ? null : 'set')}
                            options={setOptions.map(([key, option]) => ({
                              key,
                              label: withCode(option.setName ?? 'Set sconosciuto', codeOfSet(setMarks, option)),
                              icon: iconOf(option),
                              meta: option.setReleasedAt?.slice(0, 4),
                              active: key === setKeyOf(shownSet),
                              onPress: () => {
                                const candidates = (item.printings ?? []).filter((p) => setKeyOf(p) === key);
                                const setVersions = versionsOf(candidates);
                                // The same set keeps the version shown; another set starts from its plainest one.
                                const next = key === setKeyOf(item.printing) ? item.printing : printingInLanguage(setVersions[0]?.printings ?? [], item.language) ?? option;
                                // Chosen by hand (even the same set): no longer a guess from the name. The version
                                // is still to choose when the set has more than one.
                                update(item.key, () => ({ printing: next, via: 'code', checkVersion: setVersions.length > 1 }));
                                setOpenMenu(null);
                              },
                            }))}
                          />
                          {promos.length > 0 && (
                            <>
                              <Text style={[styles.fieldLabel, styles.spacing]}>Promo con timbro</Text>
                              <View style={styles.chips}>
                                <Chip
                                  label="Normale"
                                  active={!promos.some((promo) => promo.printing.externalId === item.printing.externalId)}
                                  color={currentGame.color}
                                  onPress={() => { if (regular) update(item.key, () => ({ printing: regular, via: 'code', checkVersion: false })); }}
                                />
                                {promos.map((promo) => (
                                  <Chip
                                    key={promo.printing.externalId}
                                    label={promo.label}
                                    active={promo.printing.externalId === item.printing.externalId}
                                    color={currentGame.color}
                                    // The stamp is the only difference: the language read on the card stays.
                                    onPress={() => update(item.key, () => ({ printing: promo.printing, via: 'code', checkVersion: false }))}
                                  />
                                ))}
                              </View>
                            </>
                          )}
                          {!foldedPromo && versions.length > 1 && (
                            <>
                              <Text style={[styles.fieldLabel, styles.spacing]}>Versione</Text>
                              <Dropdown
                                value={version?.label ?? 'Seleziona una versione'}
                                open={openMenu === 'printing'}
                                onToggle={() => setOpenMenu(openMenu === 'printing' ? null : 'printing')}
                                options={versions.map((option) => ({
                                  key: option.key,
                                  label: option.label,
                                  active: option.key === version?.key,
                                  onPress: () => {
                                    // The language of the copy stays: the version's printing in that language when there is one.
                                    const next = printingInLanguage(option.printings, item.language);
                                    if (next) update(item.key, () => ({ printing: next, via: 'code', checkVersion: false }));
                                    setOpenMenu(null);
                                  },
                                }))}
                              />
                            </>
                          )}
                        </>
                      )}
                      <Text style={[styles.fieldLabel, styles.spacing]}>Lingua</Text>
                      <View style={styles.chips}>
                        {languagesFor(game).map((language) => (
                          <Chip
                            key={language.id}
                            label={language.id.toUpperCase()}
                            active={item.language === language.id}
                            color={currentGame.color}
                            onPress={() => update(item.key, (i) => {
                              const match = version?.printings.find((p) => p.language === language.id);
                              return { language: language.id, printing: match ?? i.printing };
                            })}
                          />
                        ))}
                      </View>
                      <Text style={[styles.fieldLabel, styles.spacing]}>Condizione</Text>
                      <View style={styles.chips}>
                        {CONDITIONS.map((condition) => (
                          <Chip key={condition.id} label={condition.short} active={item.condition === condition.id} color={currentGame.color} onPress={() => update(item.key, () => ({ condition: condition.id }))} />
                        ))}
                      </View>
                      {hasFinish(game) && (
                        <>
                          <Text style={[styles.fieldLabel, styles.spacing]}>Finitura</Text>
                          <View style={styles.chips}>
                            <Chip label="Normale" active={!foil} color={currentGame.color} onPress={() => update(item.key, () => ({ foil: false }))} />
                            <Chip label={game === 'pokemon' ? 'Holo / Reverse' : 'Foil'} active={foil} color={currentGame.color} onPress={() => update(item.key, () => ({ foil: true }))} />
                          </View>
                          {forcedFoil !== null && <Text style={type.caption}>{forcedFoil ? 'Questa versione esiste solo foil.' : 'Questa versione esiste solo non foil.'}</Text>}
                        </>
                      )}
                    </View>
                  )}
                </View>
              );
            })}

            <ScanButton label="Scansiona altre carte" color={colors.text} onPress={scanMore} style={styles.moreButton} />
          </>
        )}
      </ScrollView>

      {items.length > 0 && (
        <View style={styles.footer}>
          <Pressable onPress={confirmSave} disabled={saving} style={({ pressed }) => [styles.saveButton, { backgroundColor: currentGame.color }, (saving || pressed) && styles.pressed]}>
            {saving ? <ActivityIndicator color={colors.accentInk} /> : (
              <Text style={styles.saveText}>Inserisci {items.length} {items.length === 1 ? 'carta' : 'carte'}{totalCopies !== items.length ? ` (${totalCopies} copie)` : ''}</Text>
            )}
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  headerWrap: { paddingHorizontal: 20 },
  content: { paddingHorizontal: 20, paddingBottom: 28, gap: 10 },
  pressed: { opacity: 0.7 },
  center: { textAlign: 'center' },
  intro: { ...type.body, marginBottom: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  empty: { alignItems: 'center', gap: 12, paddingTop: 40 },
  item: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: 10 },
  itemTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  itemBottom: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  setText: { flex: 1 },
  itemSet: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
  check: { fontSize: 12, fontWeight: '700' },
  itemCopy: { flex: 1, minWidth: 0, gap: 2 },
  itemName: { color: colors.text, fontSize: 15, fontWeight: '800' },
  itemMeta: { color: colors.muted, fontSize: 12 },
  itemUnsure: { borderColor: colors.danger },
  unsure: { color: colors.danger, fontSize: 12, fontWeight: '700' },
  stepper: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  stepperButton: { width: 32, height: 36, alignItems: 'center', justifyContent: 'center' },
  stepperText: { color: colors.text, fontSize: 18, fontWeight: '700' },
  stepperValue: { color: colors.text, fontSize: 14, fontWeight: '900', minWidth: 20, textAlign: 'center' },
  remove: { color: colors.textSecondary, fontSize: 24, paddingHorizontal: 4 },
  editor: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fieldLabel: { ...type.label, marginBottom: 7 },
  spacing: { marginTop: 14 },
  moreButton: { minHeight: 48, marginTop: 8 },
  footer: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.background },
  saveButton: { minHeight: 54, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: colors.accentInk, fontSize: 16, fontWeight: '900' },
});
