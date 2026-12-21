import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { confirmAction, notify } from '../src/dialogs';
import { getGame } from '../src/db/cards';
import { CardArt } from '../src/components/ui';
import { normalizeText } from '../src/catalog/cache';
import type { OcrLine } from '../src/scanner/ocr';
import { LiveScanner, useScannerPermission, ZOOM_FACTORS } from '../src/scanner/LiveScanner';
import { identifyCard } from '../src/scanner/identify';
import { clearScannedCards, peekScannedCards, setScannedCards, type ScannedCard } from '../src/scanner/session';
import { colors, radius } from '../src/theme';

const SCAN_HINTS = {
  magic: 'Leggo il codice in basso a sinistra (numero e “DMU • IT”): da lì ristampa e lingua.',
  yugioh: 'Leggo il codice del set sotto l’illustrazione, es. MAMS-IT040.',
  onepiece: 'Leggo il codice in basso a destra, es. OP01-024.',
  pokemon: 'Leggo il nome in alto: tieni la carta dritta e ben illuminata.',
} as const;

/**
 * Where the game prints a code, a card read only by its name has no certain printing: the scanner
 * keeps looking for the code for this many reads before it settles for the name.
 */
const NAME_ONLY_READS = 4;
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
  pokemon: 'il nome',
} as const;

const ZOOM_LABELS = ['Zoom', 'Zoom ×1.5', 'Zoom ×2'] as const;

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
  const mounted = useRef(true);

  useEffect(() => {
    runningRef.current = running;
  }, [running]);

  const updateCards = (next: ScannedCard[]) => {
    cardsRef.current = next;
    setCards(next);
  };

  const readLines = useCallback(async (lines: OcrLine[]) => {
    const result = await identifyCard(db, game.id, lines);
    if (result.kind !== 'card') {
      pendingRead.current = '';
      pendingCount.current = 0;
      emptyReads.current += 1;
      if (emptyReads.current >= EMPTY_READS_TO_REARM && Date.now() - lastCardAt.current >= EMPTY_MS_TO_REARM) {
        lastKey.current = '';
        presentKeys.current.clear();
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
    // Already counted and still in front of the camera: nothing to check again.
    if (key === lastKey.current || presentKeys.current.has(key)) return 'same' as const;
    const nameOnly = result.via === 'name' && game.id !== 'pokemon';
    // A different card while one is still in the frame is more likely a misread than a swap.
    const needed = Math.max(nameOnly ? NAME_ONLY_READS : result.confirm ? 2 : 1, presentKeys.current.size > 0 ? 2 : 1);
    pendingCount.current = pendingRead.current === key ? pendingCount.current + 1 : 1;
    pendingRead.current = key;
    if (pendingCount.current < needed) return nameOnly ? ('looking-for-code' as const) : ('checking' as const);
    pendingRead.current = '';
    pendingCount.current = 0;
    const name = result.card.nameIt ?? result.card.name;
    const detail = [result.card.setCode ?? result.card.collectorNumber, language?.toUpperCase(), foil ? 'foil' : null].filter(Boolean).join(' · ');

    // The card in front of the camera was taken by its name and now its code is read: same copy, exact printing.
    const byName = cardsRef.current.find((item) => item.key === lastKey.current && item.via === 'name');
    if (result.via === 'code' && byName && sameCard(byName.card, result.card)) {
      const merged = cardsRef.current.find((item) => item.key === key);
      updateCards(
        merged
          ? cardsRef.current.filter((item) => item !== byName).map((item) => (item === merged ? { ...item, quantity: item.quantity + byName.quantity } : item))
          : cardsRef.current.map((item) => (item === byName ? { ...item, key, card: result.card, via: 'code', foil, ...(language ? { language } : {}) } : item)),
      );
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
    updateCards([{ key, card: result.card, via: result.via, quantity: 1, ...(foil ? { foil } : {}), ...(language ? { language } : {}) }, ...cardsRef.current]);
    const text = result.via === 'name' ? `Trovata dal nome: ${name} · set da controllare` : `Trovata: ${name}${detail ? ` (${detail})` : ''}`;
    if (mounted.current) setStatus({ kind: 'found', text });
    return 'found' as const;
  }, [db, game.id]);

  /** One text at a time: while a card is being identified, newer texts are skipped. */
  const busy = useRef(false);
  const lastText = useRef({ text: '', at: 0 });
  const onLines = useCallback((lines: OcrLine[]) => {
    if (busy.current || !runningRef.current || !mounted.current) return;
    const text = lines.map((line) => line.text).join('\n');
    const now = Date.now();
    if (text === lastText.current.text && now - lastText.current.at < SAME_TEXT_MS) return;
    lastText.current = { text, at: now };
    busy.current = true;
    void (async () => {
      try {
        const outcome = await readLines(lines);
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
        <Pressable onPress={() => router.back()} style={styles.closeButton}><Text style={styles.closeText}>×</Text></Pressable>
        <View style={styles.permissionContent}>
          <Text style={styles.permissionIcon}>⌾</Text>
          <Text style={styles.permissionTitle}>Scansione continua</Text>
          <Text style={styles.permissionDescription}>Consenti a WonderBinder di usare la fotocamera: riconosce le carte che inquadri, una dopo l’altra. Il riconoscimento avviene sul telefono e nessuna foto viene salvata.</Text>
          <Pressable onPress={() => void permission.request()} style={styles.permissionButton}><Text style={styles.permissionButtonText}>Consenti fotocamera</Text></Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const statusColor = status.kind === 'found' ? game.color : status.kind === 'again' ? colors.textSecondary : colors.text;

  return (
    <View style={styles.screen}>
      <LiveScanner
        active={running}
        torch={torch}
        zoomStep={zoomStep}
        onLines={onLines}
        onReady={() => setCameraReady(true)}
        onUnavailable={onUnavailable}
      />
      <SafeAreaView style={styles.overlay} edges={['top', 'bottom']}>
        <View>
          <View style={styles.header}>
            <Pressable onPress={close} style={styles.closeButton} accessibilityLabel="Chiudi lo scanner"><Text style={styles.closeText}>×</Text></Pressable>
            <View style={styles.headerText}>
              <Text style={[styles.headerEyebrow, { color: game.color }]}>SCANNER · {game.label.toUpperCase()}</Text>
              <Text style={styles.headerTitle}>{running ? 'Passa le carte una alla volta' : 'Scansione in pausa'}</Text>
            </View>
          </View>
          <View style={styles.tools}>
            <Pressable
              onPress={() => setTorch(!torch)}
              style={({ pressed }) => [styles.toolButton, torch && { borderColor: game.color }, pressed && styles.pressed]}
              accessibilityLabel={torch ? 'Spegni la torcia' : 'Accendi la torcia'}
            >
              <Text style={[styles.toolText, torch && { color: game.color }]}>{torch ? 'Torcia accesa' : 'Torcia'}</Text>
            </Pressable>
            <Pressable
              onPress={() => setZoomStep((zoomStep + 1) % ZOOM_FACTORS.length)}
              style={({ pressed }) => [styles.toolButton, zoomStep > 0 && { borderColor: game.color }, pressed && styles.pressed]}
              accessibilityLabel="Cambia lo zoom"
            >
              <Text style={[styles.toolText, zoomStep > 0 && { color: game.color }]}>{ZOOM_LABELS[zoomStep]}</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.frameArea} pointerEvents="none">
          <View style={[styles.scanFrame, { borderColor: status.kind === 'found' ? game.color : '#FFFFFF88' }]}>
            <View style={[styles.corner, styles.cornerTL, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerTR, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerBL, { borderColor: game.color }]} />
            <View style={[styles.corner, styles.cornerBR, { borderColor: game.color }]} />
          </View>
          <View style={styles.statusPill}>
            {running && status.kind !== 'found' ? <ActivityIndicator size="small" color={game.color} /> : null}
            <Text style={[styles.statusText, { color: statusColor }]} numberOfLines={1}>{running ? status.text : 'In pausa'}</Text>
          </View>
        </View>

        <View style={styles.bottomPanel}>
          <Text style={styles.hintText}>{SCAN_HINTS[game.id]} Più copie? Togli la carta dall’inquadratura e rimettila.</Text>
          {cards.length > 0 && (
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
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8 },
  closeButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#101510E8', borderWidth: 1, borderColor: '#FFFFFF33', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#F3F4EF', fontSize: 26, lineHeight: 29, marginTop: -3 },
  headerText: { flex: 1, marginLeft: 12, backgroundColor: '#14151AB0', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  headerEyebrow: { fontSize: 11, letterSpacing: 1.7, fontWeight: '800' },
  headerTitle: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  tools: { flexDirection: 'row', justifyContent: 'center', gap: 10, marginTop: 10 },
  toolButton: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: '#14151AE0', borderWidth: 1, borderColor: '#FFFFFF33' },
  toolText: { color: colors.text, fontSize: 13, fontWeight: '800' },
  frameArea: { alignItems: 'center' },
  scanFrame: { width: 230, height: 322, borderRadius: 20, borderWidth: 1, backgroundColor: '#FFFFFF05' },
  corner: { position: 'absolute', width: 27, height: 27, borderWidth: 3 },
  cornerTL: { left: -1, top: -1, borderBottomWidth: 0, borderRightWidth: 0, borderTopLeftRadius: 12 },
  cornerTR: { right: -1, top: -1, borderBottomWidth: 0, borderLeftWidth: 0, borderTopRightRadius: 12 },
  cornerBL: { left: -1, bottom: -1, borderTopWidth: 0, borderRightWidth: 0, borderBottomLeftRadius: 12 },
  cornerBR: { right: -1, bottom: -1, borderTopWidth: 0, borderLeftWidth: 0, borderBottomRightRadius: 12 },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: 300, marginTop: 14, backgroundColor: '#14151AE8', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999 },
  statusText: { fontSize: 13, fontWeight: '800', flexShrink: 1 },
  bottomPanel: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 8, backgroundColor: '#14151AF0', borderTopWidth: 1, borderColor: '#FFFFFF1C' },
  hintText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  found: { gap: 10, paddingTop: 12 },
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
