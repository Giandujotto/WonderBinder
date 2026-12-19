import { useCallback, useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { deleteCardTraderToken, getCardTraderToken, saveCardTraderToken, verifyCardTraderToken } from '../catalog/cardtrader';
import { getYugiohIndexStatus, refreshYugiohIndex } from '../catalog/yugiohIndex';
import { ScreenHeader, SectionLabel } from '../components/ui';
import { colors, radius, type } from '../theme';

const SOURCES = [
  { game: 'Magic', source: 'Scryfall', note: 'nomi italiani e inglesi, aggiornato' },
  { game: 'Yu-Gi-Oh!', source: 'Indice notturno + YGOPRODeck', note: 'nomi italiani e inglesi, ricerca offline' },
  { game: 'Pokémon', source: 'TCGdex', note: 'nomi italiani e inglesi, aggiornato' },
  { game: 'One Piece', source: 'OPTCG API', note: 'solo inglese (non esiste edizione italiana)' },
];

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const [token, setToken] = useState('');
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [index, setIndex] = useState<{ cards: number; generatedAt: string | null } | null>(null);
  const [indexBusy, setIndexBusy] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');

  const loadIndexStatus = useCallback(() => getYugiohIndexStatus(db).then(setIndex).catch(() => setIndex(null)), [db]);

  useEffect(() => {
    void getCardTraderToken().then((stored) => setConfigured(Boolean(stored))).catch(() => setStatus('Impossibile leggere il token salvato.'));
    void loadIndexStatus();
  }, [loadIndexStatus]);

  const saveToken = async () => {
    setBusy(true);
    setStatus('Verifico il token…');
    try {
      const result = await verifyCardTraderToken(token);
      if (!result.ok) {
        setStatus(result.message);
        return;
      }
      await saveCardTraderToken(token);
      setConfigured(true);
      setToken('');
      setStatus('Token verificato e salvato. I prezzi compaiono nei raccoglitori.');
    } catch {
      setStatus('Salvataggio non riuscito. Riprova.');
    } finally {
      setBusy(false);
    }
  };

  const removeToken = async () => {
    setBusy(true);
    try {
      await deleteCardTraderToken();
      setConfigured(false);
      setStatus('Token rimosso dal dispositivo.');
    } catch {
      setStatus('Non è stato possibile rimuovere il token.');
    } finally {
      setBusy(false);
    }
  };

  const updateIndex = async () => {
    setIndexBusy(true);
    setIndexStatus('Scarico l’indice…');
    try {
      await refreshYugiohIndex(db);
      await loadIndexStatus();
      setIndexStatus('Indice aggiornato.');
    } catch (error) {
      setIndexStatus(`${error instanceof Error ? error.message : 'Download non riuscito.'} La ricerca usa YGOPRODeck online nel frattempo.`);
    } finally {
      setIndexBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <ScreenHeader eyebrow="IMPOSTAZIONI" title="Cataloghi e prezzi" />

        <SectionLabel>CATALOGHI · GRATUITI, SENZA CHIAVI</SectionLabel>
        <View style={styles.panel}>
          {SOURCES.map((item, i) => (
            <View key={item.game} style={[styles.sourceRow, i > 0 && styles.divider]}>
              <Text style={styles.sourceGame}>{item.game}</Text>
              <View style={styles.sourceCopy}>
                <Text style={styles.sourceName}>{item.source}</Text>
                <Text style={type.caption}>{item.note}</Text>
              </View>
            </View>
          ))}
        </View>

        <SectionLabel style={styles.sectionGap}>INDICE YU-GI-OH!</SectionLabel>
        <View style={styles.panel}>
          <Text style={type.body}>
            {index?.cards
              ? `${index.cards.toLocaleString('it-IT')} carte sul dispositivo${index.generatedAt ? `, aggiornate al ${new Date(index.generatedAt).toLocaleDateString('it-IT')}` : ''}.`
              : 'Indice non ancora scaricato: la ricerca usa YGOPRODeck online, che ha meno nomi italiani recenti.'}
          </Text>
          <Pressable onPress={() => void updateIndex()} disabled={indexBusy} style={({ pressed }) => [styles.secondaryButton, (pressed || indexBusy) && styles.pressed]}>
            {indexBusy ? <ActivityIndicator color={colors.text} /> : <Text style={styles.secondaryButtonText}>Aggiorna indice</Text>}
          </Pressable>
          {indexStatus ? <Text style={styles.status}>{indexStatus}</Text> : null}
        </View>

        <SectionLabel style={styles.sectionGap}>PREZZI · CARDTRADER</SectionLabel>
        <View style={styles.panel}>
          <View style={styles.statusRow}>
            <View style={[styles.dot, { backgroundColor: configured ? colors.success : colors.muted }]} />
            <Text style={styles.statusLabel}>{configured ? 'Token configurato' : 'Token non configurato'}</Text>
          </View>
          <Text style={type.caption}>Facoltativo. Con il tuo token personale CardTrader l’app mostra il prezzo minimo in vendita per ogni carta.</Text>
          <TextInput
            value={token}
            onChangeText={setToken}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            placeholder={configured ? 'Incolla un nuovo token per sostituirlo' : 'Incolla il token personale'}
            placeholderTextColor={colors.muted}
            style={styles.input}
          />
          <Pressable
            onPress={() => void saveToken()}
            disabled={busy || !token.trim()}
            style={({ pressed }) => [styles.primaryButton, (busy || !token.trim()) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>{busy ? 'Attendi…' : 'Verifica e salva'}</Text>
          </Pressable>
          {configured && (
            <Pressable onPress={() => void removeToken()} disabled={busy} style={({ pressed }) => [styles.dangerButton, pressed && styles.pressed]}>
              <Text style={styles.dangerButtonText}>Rimuovi token</Text>
            </Pressable>
          )}
          {status ? <Text style={styles.status}>{status}</Text> : null}
        </View>

        <Text style={[type.caption, styles.notice]}>Su Android il token è cifrato nel SecureStore; nel browser resta nel profilo locale. La collezione non lascia mai il dispositivo.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 620, alignSelf: 'center' },
  sectionGap: { marginTop: 26 },
  panel: { padding: 16, gap: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  sourceRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  sourceGame: { color: colors.text, fontSize: 14, fontWeight: '800', width: 86 },
  sourceCopy: { flex: 1, gap: 2 },
  sourceName: { color: colors.textSecondary, fontSize: 14, fontWeight: '700' },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  statusLabel: { color: colors.text, fontSize: 15, fontWeight: '800' },
  input: { minHeight: 50, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, color: colors.text, paddingHorizontal: 14, fontSize: 15 },
  primaryButton: { minHeight: 50, borderRadius: radius.sm, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  primaryButtonText: { color: colors.accentInk, fontSize: 15, fontWeight: '900' },
  secondaryButton: { minHeight: 46, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  secondaryButtonText: { color: colors.text, fontSize: 14, fontWeight: '800' },
  dangerButton: { minHeight: 46, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  dangerButtonText: { color: colors.danger, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.7 },
  status: { ...type.caption, color: colors.textSecondary },
  notice: { marginTop: 18 },
});
