import { useRef, useState } from 'react';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { File } from 'expo-file-system';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { getGame } from '../src/db/cards';
import { readCardText } from '../src/scanner/ocr';
import { identifyCard } from '../src/scanner/identify';
import { setPendingScan } from '../src/scanHandoff';
import { colors } from '../src/theme';

const SCAN_HINTS = {
  magic: { title: 'Nome e codice in basso a sinistra', text: 'Inquadra tutta la carta con buona luce: leggo il nome e la riga “DMU • IT” con il numero.' },
  yugioh: { title: 'Codice sotto l’illustrazione', text: 'Inquadra tutta la carta con buona luce: leggo il codice del set, es. MAMS-IT040.' },
  onepiece: { title: 'Codice in basso a destra', text: 'Inquadra tutta la carta con buona luce: leggo il codice, es. OP01-024.' },
  pokemon: { title: 'Nome in alto', text: 'Per Pokémon leggo il nome e ti mostro i risultati: scegli tu la stampa.' },
} as const;

export default function CameraScreen() {
  const params = useLocalSearchParams<{ game?: string; returnTo?: string }>();
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [cameraReady, setCameraReady] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const db = useSQLiteContext();
  const game = getGame(params.game);

  const capture = async () => {
    if (!cameraRef.current || !cameraReady || capturing) return;
    setCapturing(true);
    try {
      const picture = await cameraRef.current.takePictureAsync({ quality: 0.9 });
      if (!picture?.uri) return;
      // The photo is only read, never kept: the binder uses the catalog image.
      const lines = await readCardText(picture.uri);
      if (Platform.OS !== 'web') {
        try { new File(picture.uri).delete(); } catch { /* temporary file, the OS clears it anyway */ }
      }
      if (!lines) {
        Alert.alert('Riconoscimento non disponibile', 'Il riconoscimento delle carte funziona nell’app installata (development build), non in Expo Go o nel browser. Cerca la carta per nome.');
        return;
      }
      setPendingScan(await identifyCard(db, game.id, lines));
      if (params.returnTo === 'add-card') router.back();
      else router.replace({ pathname: '/add-card', params: { game: game.id } });
    } catch (error) {
      console.error('Unable to scan card', error);
      Alert.alert('Scansione non riuscita', 'Controlla la fotocamera e riprova, oppure cerca la carta per nome.');
    } finally {
      setCapturing(false);
    }
  };

  if (!permission) {
    return <View style={styles.loading}><Text style={styles.loadingText}>Avvio fotocamera…</Text></View>;
  }

  if (!permission.granted) {
    return (
      <SafeAreaView style={styles.permissionScreen}>
        <Pressable onPress={() => router.back()} style={styles.closeButton}><Text style={styles.closeText}>×</Text></Pressable>
        <View style={styles.permissionContent}>
          <Text style={styles.permissionIcon}>⌾</Text>
          <Text style={styles.permissionTitle}>Una foto alla volta.</Text>
          <Text style={styles.permissionDescription}>Consenti a WonderBinder di accedere alla fotocamera per riconoscere le carte dalla scritta stampata. Le foto non vengono salvate.</Text>
          <Pressable onPress={requestPermission} style={styles.permissionButton}><Text style={styles.permissionButtonText}>Consenti fotocamera</Text></Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <View style={styles.screen}>
      <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" onCameraReady={() => setCameraReady(true)} />
      <SafeAreaView style={styles.overlay} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.closeButton}><Text style={styles.closeText}>×</Text></Pressable>
          <View style={styles.headerText}>
            <Text style={styles.headerEyebrow}>SCANNER · {game.label.toUpperCase()}</Text>
            <Text style={styles.headerTitle}>Inquadra la carta</Text>
          </View>
          <View style={styles.headerSpacer} />
        </View>
        <View style={styles.frameArea} pointerEvents="none">
          <View style={styles.scanFrame}>
            <View style={[styles.corner, styles.cornerTL]} />
            <View style={[styles.corner, styles.cornerTR]} />
            <View style={[styles.corner, styles.cornerBL]} />
            <View style={[styles.corner, styles.cornerBR]} />
            <View style={styles.scanLine} />
          </View>
          <Text style={styles.frameLabel}>ALLINEA QUI IL FRONTE DELLA CARTA</Text>
        </View>
        <View style={styles.bottomPanel}>
          <Text style={styles.hintTitle}>{SCAN_HINTS[game.id].title}</Text>
          <Text style={styles.hintText}>{SCAN_HINTS[game.id].text}</Text>
          <Pressable onPress={capture} disabled={!cameraReady || capturing} style={[styles.captureButton, (!cameraReady || capturing) && styles.captureDisabled]} accessibilityLabel="Scansiona la carta">
            {capturing ? <ActivityIndicator color={colors.background} /> : <View style={styles.captureInner} />}
          </Pressable>
          <Text style={styles.captureLabel}>{capturing ? 'RICONOSCO LA CARTA…' : 'SCANSIONA'}</Text>
          <Text style={styles.recognitionNote}>La foto serve solo a riconoscere la carta e non viene salvata.</Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  overlay: { flex: 1, justifyContent: 'space-between' },
  loading: { flex: 1, backgroundColor: colors.background, justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: colors.text, fontSize: 14 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingTop: 8 },
  closeButton: { width: 42, height: 42, borderRadius: 14, backgroundColor: '#101510E8', borderWidth: 1, borderColor: '#FFFFFF33', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: '#F3F4EF', fontSize: 26, lineHeight: 29, marginTop: -3 },
  headerText: { flex: 1, marginLeft: 12 },
  headerEyebrow: { color: colors.accent, fontSize: 11, letterSpacing: 1.7, fontWeight: '800' },
  headerTitle: { color: colors.text, fontSize: 19, fontWeight: '800', marginTop: 3 },
  headerSpacer: { width: 42 },
  frameArea: { alignItems: 'center', marginTop: 20 },
  scanFrame: { width: 250, height: 350, borderRadius: 23, borderWidth: 1, borderColor: '#FFFFFF88', backgroundColor: '#FFFFFF05', overflow: 'hidden' },
  corner: { position: 'absolute', width: 27, height: 27, borderColor: colors.accent, borderWidth: 3 },
  cornerTL: { left: -1, top: -1, borderBottomWidth: 0, borderRightWidth: 0, borderTopLeftRadius: 12 },
  cornerTR: { right: -1, top: -1, borderBottomWidth: 0, borderLeftWidth: 0, borderTopRightRadius: 12 },
  cornerBL: { left: -1, bottom: -1, borderTopWidth: 0, borderRightWidth: 0, borderBottomLeftRadius: 12 },
  cornerBR: { right: -1, bottom: -1, borderTopWidth: 0, borderLeftWidth: 0, borderBottomRightRadius: 12 },
  scanLine: { position: 'absolute', top: '48%', left: 12, right: 12, height: 1, backgroundColor: '#B9A8D277' },
  frameLabel: { color: colors.text, fontSize: 11, letterSpacing: 1.3, fontWeight: '700', marginTop: 16, backgroundColor: '#14151AE8', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7 },
  bottomPanel: { alignItems: 'center', paddingHorizontal: 27, paddingTop: 19, paddingBottom: 8, backgroundColor: '#14151AE8', borderTopWidth: 1, borderColor: '#FFFFFF1C' },
  hintTitle: { color: colors.text, fontSize: 16, fontWeight: '800' },
  hintText: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, textAlign: 'center', maxWidth: 280, marginTop: 5 },
  captureButton: { width: 67, height: 67, borderRadius: 34, borderWidth: 3, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', marginTop: 17 },
  captureDisabled: { opacity: 0.5 },
  captureInner: { width: 51, height: 51, borderRadius: 26, backgroundColor: colors.accent },
  captureLabel: { color: colors.accent, fontSize: 11, fontWeight: '900', letterSpacing: 1.5, marginTop: 7 },
  recognitionNote: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 11, marginBottom: 2 },
  permissionScreen: { flex: 1, backgroundColor: colors.background, paddingTop: 8, paddingHorizontal: 20 },
  permissionContent: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12 },
  permissionIcon: { color: colors.accent, fontSize: 45, marginBottom: 16 },
  permissionTitle: { color: colors.text, fontSize: 23, fontWeight: '800', textAlign: 'center' },
  permissionDescription: { color: colors.textSecondary, fontSize: 14, lineHeight: 19, textAlign: 'center', marginTop: 10, maxWidth: 300 },
  permissionButton: { backgroundColor: colors.accent, paddingVertical: 13, paddingHorizontal: 20, borderRadius: 13, marginTop: 22 },
  permissionButtonText: { color: colors.accentInk, fontSize: 12, fontWeight: '800' },
});
