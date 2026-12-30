import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction, notify } from '../src/dialogs';
import { getGame } from '../src/db/cards';
import { BoltIcon, CardArt, CloseIcon } from '../src/components/ui';
import { normalizeText } from '../src/catalog/cache';
import type { Area, ScanRead } from '../src/scanner/ocr';
import { LiveScanner, useScannerPermission, ZOOM_FACTORS } from '../src/scanner/LiveScanner';
import { onePiecePrintings } from '../src/catalog/onepiece';
import { identifyCard } from '../src/scanner/identify';
import { prepareScanner } from '../src/scanner/newGames';
import { clearScannedCards, moveCopy, peekScannedCards, readRank, setScannedCards, type ScannedCard } from '../src/scanner/session';
import { colors, radius } from '../src/theme';

const SCAN_HINTS = {
  magic: 'Leggo il codice in basso (“DMU • IT” e numero). Sulle carte retro: anno, numero e illustratore.',
  yugioh: 'Leggo il codice del set sotto l’illustrazione, es. MAMS-IT040.',
  onepiece: 'Leggo il codice in basso a destra, es. OP01-024, e la stellina ★ delle arti alternative.',
  pokemon: 'Leggo set e numero in basso, es. SVI IT 025/198, e il nome in alto: inquadra la carta intera.',
  lorcana: 'Leggo il codice in basso a sinistra, es. 14/204 • IT • 3.',
  riftbound: 'Leggo il codice in basso a sinistra, es. OGN • 066/298.',
} as const;

/**
 * Where the game prints a code, a card read only by its name (or without its number) has no certain
 * printing: the scanner keeps looking for the code for this many reads before it settles.
 */
const UNSURE_READS = 4;
/**
 * A card counts as a new copy only after the frame was empty for this many reads and this long:
 * the video gives several reads a second, and blurry frames come and go while the card stays put.
 */
const EMPTY_READS_TO_REARM = 3;
const EMPTY_MS_TO_REARM = 1200;
/** The OCR hands back its last result until a newer frame is done: the same text again is no new evidence. */
const SAME_TEXT_MS = 1000;

const CODE_PLACE = {
  magic: 'il codice in basso a sinistra',
  yugioh: 'il codice sotto l’illustrazione',
  onepiece: 'il codice in basso a destra',
  pokemon: 'il numero in basso',
  lorcana: 'il codice in basso a sinistra',
  riftbound: 'il codice in basso a sinistra',
} as const;

const ZOOM_LABELS = ['1×', '1,5×', '2×'] as const;
const TORCH_ON = '#FFD76A';

/** A short vibration for every card found, so the cards can be passed without watching the screen. */
function vibrateFound() {
  const done = Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm)
    : Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  void done.catch(() => undefined);
}

type Status = { kind: 'idle' | 'reading' | 'found' | 'again'; text: string };

/** The same card whatever its printing, to swap a read by name for the exact printing. */
const sameCard = (a: ScannedCard['card'], b: ScannedCard['card']) =>
  normalizeText(a.nameEn ?? a.name) === normalizeText(b.nameEn ?? b.name);

export default function CameraScreen() {
  const params = useLocalSearchParams<{ game?: string }>();
  const db = useSQLiteContext();
  const game = getGame(params.game);
  const permission = useScannerPermission();
  const [cameraReady, setCameraReady] = useState(false);
  const [torch, setTorch] = useState(false);
  const [zoomStep, setZoomStep] = useState(0);
  const [running, setRunning] = useState(true);
  /** Where the frame is over the preview: only the text inside it is read. */
  const screenRef = useRef<ComponentRef<typeof View>>(null);
  const scanFrameRef = useRef<ComponentRef<typeof View>>(null);
  const [frameArea, setFrameArea] = useState<{ frame: Area; screen: { width: number; height: number } } | null>(null);
  const measureFrame = () => {
    screenRef.current?.measureInWindow((screenX, screenY, screenWidth, screenHeight) => {
      scanFrameRef.current?.measureInWindow((x, y, frameWidth, frameHeight) => {
        if (!screenWidth || !frameWidth) return;
        const left = x - screenX;
        const top = y - screenY;
        setFrameArea({ frame: { left, top, right: left + frameWidth, bottom: top + frameHeight }, screen: { width: screenWidth, height: screenHeight } });
      });
    });
  };
  // Coming back from the review keeps the cards already found.
  const [initialCards] = useState<ScannedCard[]>(() => {
    const carried = peekScannedCards();
    return carried && carried.game === game.id ? carried.cards : [];
  });
  useEffect(() => clearScannedCards(), []);
  const [cards, setCards] = useState<ScannedCard[]>(initialCards);
  const [status, setStatus] = useState<Status>({ kind: 'idle', text: 'Inquadra una carta' });

  // The loop reads these through refs, so it never restarts while the list changes.
  const runningRef = useRef(true);
  const cardsRef = useRef<ScannedCard[]>(initialCards);
  /** Last card read, to ignore the same card while it stays in front of the camera. */
  const lastKey = useRef('');
  /** An uncertain read (name only, or a code whose name did not match) must repeat before it counts. */
  const pendingRead = useRef('');
  const pendingCount = useRef(0);
  /** Reads in a row with no card: once the card has left the frame, showing it again adds a copy. */
  const emptyReads = useRef(0);
  /** When a card was last read in the frame. */
  const lastCardAt = useRef(0);
  /**
   * Every card counted while the card stayed in the frame. A misread (another card for a moment)
   * and then the right card again must not add copies of either.
   */
  const presentKeys = useRef(new Set<string>());
  /** One Piece: the version counted for each code in the frame, corrected if a star shows up later. */
  const presentVersions = useRef(new Map<string, { key: string; marked: boolean }>());
  const mounted = useRef(true);

  // Catalogs loaded whole (and the Pokémon set codes): ready before the first card.
  useEffect(() => {
    if (game.id === 'onepiece') void onePiecePrintings('').catch(() => undefined);
    else void prepareScanner(game.id).catch(() => undefined);
  }, [game.id]);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  const updateCards = (next: ScannedCard[]) => {
    cardsRef.current = next;
    setCards(next);
  };

  const readLines = useCallback(async (read: ScanRead) => {
    const result = await identifyCard(db, game.id, read);
    if (result.kind !== 'card') {
      emptyReads.current += 1;
      // A blurred frame between two good reads does not start the count again.
      if (emptyReads.current >= EMPTY_READS_TO_REARM) {
        pendingRead.current = '';
        pendingCount.current = 0;
      }
      if (emptyReads.current >= EMPTY_READS_TO_REARM && Date.now() - lastCardAt.current >= EMPTY_MS_TO_REARM) {
        lastKey.current = '';
        presentKeys.current.clear();
        presentVersions.current.clear();
      }
      return 'nothing' as const;
    }
    emptyReads.current = 0;
    lastCardAt.current = Date.now();
    // The language printed in the code is part of the copy: an IT and an EN copy are two entries.
    const language = result.language ?? result.card.language;
    // Foil and non-foil copies are two entries too.
    const foil = result.foil === true;
    const key = `${result.card.externalId}:${language ?? ''}${foil ? ':foil' : ''}`;
    // Unsure which printing: read by name, or with the set but not the number.
    const unsure = readRank(result) < 2;
    // The same card, still in front of the camera, already in the list from a read that was not exact.
    const earlier = cardsRef.current.filter((item) => presentKeys.current.has(item.key) && sameCard(item.card, result.card));
    const lessExact = earlier.find((item) => readRank(item) < readRank(result));
    if (!lessExact) {
      // Already counted and still in front of the camera: nothing to check again.
      if (key === lastKey.current || presentKeys.current.has(key)) return 'same' as const;
      // A blurred read of a card already counted, not another copy.
      if (unsure && earlier.length > 0) return 'same' as const;
    }
    // The same code in another version, card never moved: the star comes and goes with focus and glare.
    // Seen once it counts, so it only corrects an ordinary version already found.
    const counted = result.version && presentVersions.current.get(result.version.code);
    if (counted && (counted.marked || !result.version?.marked)) return 'same' as const;
    const checkVersion = result.version ? !result.version.certain : result.checkVersion;
    // A different card while one is still in the frame is more likely a misread than a swap.
    const needed = Math.max(unsure ? UNSURE_READS : result.confirm ? 2 : 1, presentKeys.current.size > 0 ? 2 : 1);
    // Unsure reads of a card count together, whether the set was read or not.
    const pendingKey = unsure ? `unsure:${normalizeText(result.card.nameEn ?? result.card.name)}` : key;
    pendingCount.current = pendingRead.current === pendingKey ? pendingCount.current + 1 : 1;
    pendingRead.current = pendingKey;
    if (pendingCount.current < needed) return unsure ? ('looking-for-code' as const) : ('checking' as const);
    pendingRead.current = '';
    pendingCount.current = 0;
    const name = result.card.nameIt ?? result.card.name;
    const printed = game.id === 'magic' || game.id === 'pokemon' || game.id === 'lorcana' ? [result.card.setCode, result.card.collectorNumber].filter(Boolean).join(' ') : result.card.setCode ?? result.card.collectorNumber;
    const entry: ScannedCard = {
      key, card: result.card, via: result.via, quantity: 1, checkVersion, guessed: result.guessed, ...(foil ? { foil } : {}), ...(language ? { language } : {}),
    };
    const detail = [printed, language?.toUpperCase(), foil ? 'foil' : null].filter(Boolean).join(' · ');

    if (result.version) presentVersions.current.set(result.version.code, { key, marked: result.version.marked });
    if (counted) {
      // One copy moves from the ordinary version to the one with the star.
      updateCards(moveCopy(cardsRef.current, counted.key, entry));
      lastKey.current = key;
      presentKeys.current.add(key);
      if (mounted.current) setStatus({ kind: 'found', text: `Versione trovata: ${name}` });
      return 'found' as const;
    }

    // The card in front of the camera was not exact and now its code is read: same copy, right printing.
    if (lessExact) {
      updateCards(moveCopy(cardsRef.current, lessExact.key, entry));
      lastKey.current = key;
      presentKeys.current.add(key);
      if (mounted.current) setStatus({ kind: 'found', text: `Ristampa trovata: ${name}${detail ? ` (${detail})` : ''}` });
      return 'found' as const;
    }

    lastKey.current = key;
    presentKeys.current.add(key);
    const existing = cardsRef.current.find((item) => item.key === key);
    if (existing) {
      // Back in front of the camera after leaving it: another copy.
      const quantity = existing.quantity + 1;
      updateCards([{ ...existing, quantity }, ...cardsRef.current.filter((item) => item !== existing)]);
      if (mounted.current) setStatus({ kind: 'found', text: `${name} · ${quantity} copie` });
      return 'found' as const;
    }
    updateCards([entry, ...cardsRef.current]);
    const text = result.via === 'name' ? `Trovata dal nome: ${name} · set da controllare` : result.guessed ? `Trovata: ${name} · versione da controllare` : `Trovata: ${name}${detail ? ` (${detail})` : ''}`;
    if (mounted.current) setStatus({ kind: 'found', text });
    return 'found' as const;
  }, [db, game.id]);

  /** One text at a time: while a card is being identified, newer texts are skipped. */
  const busy = useRef(false);
  const lastText = useRef({ text: '', at: 0 });
  const onRead = useCallback((read: ScanRead) => {
    if (busy.current || !runningRef.current || !mounted.current) return;
    const text = read.lines.map((line) => line.text).join('\n');
    const now = Date.now();
    if (text === lastText.current.text && now - lastText.current.at < SAME_TEXT_MS) return;
    lastText.current = { text, at: now };
    busy.current = true;
    void (async () => {
      try {
        const outcome = await readLines(read);
        if (!mounted.current || !runningRef.current) return;
        if (outcome === 'found') vibrateFound();
        if (outcome === 'checking') setStatus({ kind: 'reading', text: 'Verifico… tieni ferma la carta' });
        if (outcome === 'looking-for-code') setStatus({ kind: 'reading', text: `Cerco ${CODE_PLACE[game.id]}…` });
        if (outcome === 'nothing') setStatus((current) => (current.kind === 'reading' ? current : { kind: 'reading', text: 'Cerco una carta…' }));
      } catch (error) {
        console.warn('Scanner read failed', error);
      } finally {
        busy.current = false;
      }
    })();
  }, [readLines, game.id]);

  const onUnavailable = useCallback(() => {
    setRunning(false);
    notify('Riconoscimento non disponibile', Platform.OS === 'web'
      ? 'Il riconoscimento delle carte funziona nell’app installata sul telefono, non nel browser. Cerca la carta per nome.'
      : 'Il riconoscimento del testo non è partito su questo telefono. Cerca la carta per nome.');
  }, []);

  useEffect(() => {
    mounted.current = true;
  }, []);
  useEffect(() => () => { mounted.current = false; runningRef.current = false; }, []);

  const changeQuantity = (key: string, delta: number) => {
    updateCards(cardsRef.current.map((item) => (item.key === key ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item)));
  };
  const remove = (key: string) => {
    if (lastKey.current === key) lastKey.current = '';
    updateCards(cardsRef.current.filter((item) => item.key !== key));
  };

  /** Leaving with cards found asks first: they are saved only from the review. */
  const close = useCallback(() => {
    const copies = cardsRef.current.reduce((sum, item) => sum + item.quantity, 0);
    if (!copies) {
      router.back();
      return;
    }
    confirmAction(
      'Uscire dallo scanner?',
      `${copies === 1 ? 'La carta trovata non verrà salvata' : `Le ${copies} carte trovate non verranno salvate`}. Per tenerle tocca «Fine».`,
      'Esci',
      () => { runningRef.current = false; router.back(); },
    );
  }, []);
  // Android back does the same.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!cardsRef.current.length) return false;
      close();
      return true;
    });
    return () => subscription.remove();
  }, [close]);

  const finish = () => {
    runningRef.current = false;
    setRunning(false);
    if (!cardsRef.current.length) {
      router.back();
      return;
    }
    setScannedCards(game.id, cardsRef.current);
    router.replace({ pathname: '/scan-review', params: { game: game.id } });
  };

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <Pressable onPress={() => router.back()} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Chiudi lo scanner"><CloseIcon color="#F3F4EF" /></Pressable>
        <View style={styles.permissionContent}>
          <Text style={styles.permissionIcon}>⌾</Text>
          <Text style={styles.permissionTitle}>Scansione continua</Text>
          <Text style={styles.permissionDescription}>Consenti a WonderBinder di usare la fotocamera: riconosce le carte che inquadri, una dopo l’altra. Il riconoscimento avviene sul telefono e nessuna foto viene salvata.</Text>
          <Pressable onPress={() => void permission.request()} style={styles.permissionButton}><Text style={styles.permissionButtonText}>{permission.refused ? 'Apri le impostazioni' : 'Consenti fotocamera'}</Text></Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const statusColor = status.kind === 'found' ? game.color : status.kind === 'again' ? colors.textSecondary : colors.text;

  return (
    <View ref={screenRef} style={styles.screen} onLayout={measureFrame} collapsable={false}>
      <LiveScanner
        active={running}
        torch={torch}
        zoomStep={zoomStep}
        findStar={game.id === 'onepiece'}
        frameArea={frameArea}
        onRead={onRead}
        onReady={() => setCameraReady(true)}
        onUnavailable={onUnavailable}
      />
      <SafeAreaView style={styles.overlay} edges={['top', 'bottom']}>
        <View>
          <View style={styles.header}>
            <Pressable onPress={close} style={styles.closeButton} accessibilityRole="button" accessibilityLabel="Chiudi lo scanner"><CloseIcon color="#F3F4EF" /></Pressable>
            <View style={styles.headerText}>
              <Text style={[styles.headerEyebrow, { color: game.color }]} numberOfLines={1}>SCANNER · {game.label.toUpperCase()}</Text>
              <Text style={styles.headerTitle} numberOfLines={1}>{running ? 'Passa le carte' : 'In pausa'}</Text>
            </View>
            <Pressable
              onPress={() => setTorch(!torch)}
              style={({ pressed }) => [styles.toolButton, torch && { backgroundColor: TORCH_ON, borderColor: TORCH_ON }, pressed && styles.pressed]}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={torch ? 'Spegni la torcia' : 'Accendi la torcia'}
            >
              <BoltIcon color={torch ? colors.accentInk : colors.text} />
            </Pressable>
            <Pressable
              onPress={() => setZoomStep((zoomStep + 1) % ZOOM_FACTORS.length)}
              style={({ pressed }) => [styles.toolButton, zoomStep > 0 && { backgroundColor: game.color, borderColor: game.color }, pressed && styles.pressed]}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel={`Zoom ${ZOOM_LABELS[zoomStep]}, tocca per cambiarlo`}
            >
              <Text style={[styles.toolText, zoomStep > 0 && { color: colors.accentInk }]} maxFontSizeMultiplier={1.1}>{ZOOM_LABELS[zoomStep]}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.frameArea} pointerEvents="none" onLayout={measureFrame}>
          {/* Above the frame: below it, it would cover the code printed at the bottom of the card. */}
          <View style={styles.statusPill}>
            {running && status.kind !== 'found' ? <ActivityIndicator size="small" color={game.color} /> : null}
            <Text style={[styles.statusText, { color: statusColor }]} numberOfLines={1}>{running ? status.text : 'In pausa'}</Text>
          </View>
          <View ref={scanFrameRef} onLayout={measureFrame} collapsable={false} style={[styles.scanFrame, { borderColor: status.kind === 'found' ? game.color : '#FFFFFF88' }]}>
            <View style={[styles.corner, styles.cornerTL, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerTR, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerBL, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerBR, { borderColor: game.color }]} />
          </View>
        </View>

        <View style={styles.bottomPanel}>
          {/* Same height with and without cards, so the frame does not move when the first one is found. */}
          <View style={styles.foundArea}>
            {cards.length === 0 ? (
              <Text style={styles.hintText}>{SCAN_HINTS[game.id]} Più copie? Togli la carta dall’inquadratura e rimettila.</Text>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.found}>
                {cards.map((item) => (
                  <View key={item.key} style={styles.foundCard}>
                    <CardArt uri={item.card.thumbnailUrl ?? item.card.imageUrl} game={game} width={58} />
                    <Text style={styles.foundName} numberOfLines={1}>{item.card.nameIt ?? item.card.name}</Text>
                    <View style={styles.foundActions}>
                      <Pressable onPress={() => (item.quantity > 1 ? changeQuantity(item.key, -1) : remove(item.key))} hitSlop={6} accessibilityLabel="Togli una copia">
                        <Text style={styles.foundAction}>{item.quantity > 1 ? '−' : '×'}</Text>
                      </Pressable>
                      <Text style={styles.foundQty}>{item.quantity}</Text>
                      <Pressable onPress={() => changeQuantity(item.key, 1)} hitSlop={6} accessibilityLabel="Aggiungi una copia">
                        <Text style={styles.foundAction}>+</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </ScrollView>
            )}
          </View>
          <View style={styles.controls}>
            <Pressable onPress={() => setRunning(!running)} disabled={!cameraReady} style={({ pressed }) => [styles.pauseButton, pressed && styles.pressed]}>
              <Text style={styles.pauseText}>{running ? 'Pausa' : 'Riprendi'}</Text>
            </Pressable>
            <Pressable onPress={finish} style={({ pressed }) => [styles.finishButton, { backgroundColor: game.color }, pressed && styles.pressed]}>
              <Text style={styles.finishText}>{cards.length ? `Fine · rivedi ${cards.length}` : 'Chiudi'}</Text>
            </Pressable>
          </View>
          <Text style={styles.recognitionNote}>Il riconoscimento avviene sul telefono: nessuna foto viene scattata o salvata.</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  overlay: { flex: 1, justifyContent: 'space-between' },
  pressed: { opacity: 0.75 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  closeButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#101510E8', borderWidth: 1, borderColor: '#FFFFFF33', alignItems: 'center', justifyContent: 'center' },
  headerText: { flex: 1, backgroundColor: '#14151AB0', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  headerEyebrow: { fontSize: 11, letterSpacing: 0.8, fontWeight: '800' },
  headerTitle: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  toolButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#14151AE8', borderWidth: 1, borderColor: '#FFFFFF66', alignItems: 'center', justifyContent: 'center' },
  toolText: { color: colors.text, fontSize: 13, fontWeight: '800', textAlign: 'center', includeFontPadding: false },
  frameArea: { alignItems: 'center' },
  scanFrame: { width: 230, height: 322, borderRadius: 20, borderWidth: 1, backgroundColor: '#FFFFFF05' },
  corner: { position: 'absolute', width: 27, height: 27, borderWidth: 3 },
  cornerTL: { left: -1, top: -1, borderBottomWidth: 0, borderRightWidth: 0, borderTopLeftRadius: 12 },
  cornerTR: { right: -1, top: -1, borderBottomWidth: 0, borderLeftWidth: 0, borderTopRightRadius: 12 },
  cornerBL: { left: -1, bottom: -1, borderTopWidth: 0, borderRightWidth: 0, borderBottomLeftRadius: 12 },
  cornerBR: { right: -1, bottom: -1, borderTopWidth: 0, borderLeftWidth: 0, borderBottomRightRadius: 12 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 300, marginBottom: 12, backgroundColor: '#14151AE8', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  statusText: { fontSize: 13, fontWeight: '800', flexShrink: 1 },
  bottomPanel: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 8, backgroundColor: '#14151AF0', borderTopWidth: 1, borderColor: '#FFFFFF1C' },
  hintText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  foundArea: { minHeight: 136, justifyContent: 'center' },
  found: { gap: 10 },
  foundCard: { width: 76, alignItems: 'center' },
  foundName: { color: colors.text, fontSize: 11, fontWeight: '700', marginTop: 4, maxWidth: 76 },
  foundActions: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 2 },
  foundAction: { color: colors.textSecondary, fontSize: 20, fontWeight: '700', paddingHorizontal: 2 },
  foundQty: { color: colors.text, fontSize: 13, fontWeight: '900' },
  controls: { flexDirection: 'row', gap: 10, marginTop: 14 },
  pauseButton: { minHeight: 50, paddingHorizontal: 18, borderRadius: radius.md, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  pauseText: { color: colors.text, fontSize: 15, fontWeight: '800' },
  finishButton: { flex: 1, minHeight: 50, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  finishText: { color: colors.accentInk, fontSize: 15, fontWeight: '900' },
  recognitionNote: { color: colors.muted, fontSize: 11, textAlign: 'center', marginTop: 10 },
  permissionScreen: { flex: 1, backgroundColor: colors.background, paddingTop: 8, paddingHorizontal: 20 },
  permissionContent: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12 },
  permissionIcon: { color: colors.accent, fontSize: 45, marginBottom: 16 },
  permissionTitle: { color: colors.text, fontSize: 23, fontWeight: '800', textAlign: 'center' },
  permissionDescription: { color: colors.textSecondary, fontSize: 14, lineHeight: 19, textAlign: 'center', marginTop: 10, maxWidth: 300 },
  permissionButton: { backgroundColor: colors.accent, paddingVertical: 13, paddingHorizontal: 20, borderRadius: 13, marginTop: 22 },
  permissionButtonText: { color: colors.accentInk, fontSize: 12, fontWeight: '800' },
});
