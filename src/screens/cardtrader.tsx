import { useCallback, useEffect, useState } from 'react';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ALERT_LEVELS, getAlertPercent, setAlertPercent } from '../alertSetting';
import { deleteCardTraderToken, getCardTraderToken, saveCardTraderToken, verifyCardTraderToken } from '../catalog/cardtrader';
import { getYugiohIndexStatus, refreshYugiohIndex } from '../catalog/yugiohIndex';
import { BackupPanel } from '../components/BackupPanel';
import { Chip, ScreenHeader, SectionLabel } from '../components/ui';
import { ALERT_DAYS, ALERT_MIN_EUROS } from '../db/alerts';
import type { GameId } from '../db/cards';
import { COMING_SOON, READY_GAMES, setGameVisible, useHiddenGames } from '../games';
import { colors, radius, type } from '../theme';

const SOURCES: Record<GameId, { source: string; note: string }> = {
  magic: { source: 'Scryfall', note: 'nomi italiani e inglesi, aggiornato' },
  yugioh: { source: 'Indice mensile + YGOPRODeck', note: 'nomi italiani e inglesi, ricerca offline' },
  pokemon: { source: 'TCGdex', note: 'nomi italiani e inglesi, aggiornato' },
  lorcana: { source: 'LorcanaJSON', note: 'nomi italiani e inglesi, ricerca offline' },
  riftbound: { source: 'Riftcodex', note: 'solo inglese (non esiste edizione italiana)' },
  onepiece: { source: 'OPTCG API', note: 'solo inglese (non esiste edizione italiana)' },
};

export default function SettingsScreen() {
  const db = useSQLiteContext();
  const hiddenGames = useHiddenGames();
  const [token, setToken] = useState('');
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [index, setIndex] = useState<{ cards: number; generatedAt: string | null } | null>(null);
  const [indexBusy, setIndexBusy] = useState(false);
  const [indexStatus, setIndexStatus] = useState('');
  const [alertPercent, setPercent] = useState<number | null>(null);
  const alertLevel = ALERT_LEVELS.find((level) => level.percent === alertPercent);

  const loadIndexStatus = useCallback(() => getYugiohIndexStatus(db).then(setIndex).catch(() => setIndex(null)), [db]);

  useEffect(() => {
    void getCardTraderToken().then((stored) => setConfigured(Boolean(stored))).catch(() => setStatus('Impossibile leggere il token salvato.'));
    void loadIndexStatus();
    void getAlertPercent().then(setPercent);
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
        <ScreenHeader eyebrow="IMPOSTAZIONI" title="Giochi e prezzi" />

        <SectionLabel>GIOCHI</SectionLabel>
        <View style={styles.panel}>
          {hiddenGames && READY_GAMES.map((game, i) => {
            const visible = !hiddenGames.has(game.id);
            return (
              <View key={game.id} style={[styles.sourceRow, i > 0 && styles.divider]}>
                <View style={styles.sourceCopy}>
                  <Text style={styles.sourceGame}>{game.label}</Text>
                  <Text style={type.caption}>{SOURCES[game.id].source} · {SOURCES[game.id].note}</Text>
                </View>
                <Switch
                  value={visible}
                  // At least one game stays on.
                  disabled={visible && READY_GAMES.filter((other) => !hiddenGames.has(other.id)).length === 1}
                  onValueChange={(value) => void setGameVisible(game.id, value).catch(() => undefined)}
                  trackColor={{ false: colors.borderStrong, true: game.color }}
                  thumbColor={colors.text}
                  accessibilityLabel={`Mostra ${game.label}`}
                />
              </View>
            );
          })}
          {hiddenGames && COMING_SOON.map((game) => (
            <View key={game.id} style={[styles.sourceRow, styles.divider]}>
              <Text style={[styles.sourceGame, styles.sourceCopy, styles.soon]}>{game.label}</Text>
              <Text style={[type.caption, styles.soonLabel]}>Coming soon</Text>
            </View>
          ))}
        </View>
        <Text style={[type.caption, styles.gamesNote]}>Un gioco spento sparisce da home, ricerca e valore totale. Le sue carte restano salvate e tornano quando lo riaccendi.</Text>

        {hiddenGames && !hiddenGames.has('yugioh') && <>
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
        </>}

        <SectionLabel style={styles.sectionGap}>PREZZI · AVVISI</SectionLabel>
        <View style={styles.panel}>
          <Text style={type.body}>Avvisami nella home quando il prezzo di una carta sale di almeno:</Text>
          <View style={styles.levels}>
            {ALERT_LEVELS.map((level) => (
              <Chip key={level.percent} label={level.label} active={level.percent === alertPercent} onPress={() => { setPercent(level.percent); void setAlertPercent(level.percent).catch(() => undefined); }} />
            ))}
          </View>
          <Text style={type.caption}>{alertLevel ? `Vale anche per i cali: ${alertLevel.fall} del prezzo. ` : ''}Conta gli ultimi {ALERT_DAYS} giorni e solo differenze di almeno € {ALERT_MIN_EUROS}, confermate in un secondo giorno.</Text>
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

        <SectionLabel style={styles.sectionGap}>BACKUP</SectionLabel>
        <BackupPanel />

        <Text style={[type.caption, styles.notice]}>Su Android il token è cifrato nel SecureStore; nel browser resta nel profilo locale. La collezione resta sul dispositivo, tranne i file che esporti tu.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: 20, paddingBottom: 32, width: '100%', maxWidth: 620, alignSelf: 'center' },
  sectionGap: { marginTop: 26 },
  panel: { padding: 16, gap: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  sourceRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 12 },
  sourceGame: { color: colors.text, fontSize: 15, fontWeight: '800' },
  sourceCopy: { flex: 1, gap: 2 },
  soon: { color: colors.muted },
  soonLabel: { fontWeight: '800' },
  gamesNote: { marginTop: 10 },
  levels: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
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
