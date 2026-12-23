import { useCallback, useEffect, useRef, useState } from 'react';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { ALERT_KEY } from '../alertSetting';
import { backupSummary, createBackup, readBackup, restoreBackup, type Backup, type BackupSettings } from '../backup/data';
import { cardsCsv } from '../backup/csv';
import { fileDay, pickTextFile, saveFile, shareFile, type ExportFile } from '../backup/files';
import { cardsWithoutImage, deleteUnusedImages, downloadMissingImages, restoredImage } from '../backup/images';
import { useCatalogProviders } from '../catalog';
import { listCards, type GameId } from '../db/cards';
import { listGroupContents, listGroups } from '../db/groups';
import { listPriceHistory } from '../db/history';
import { chooseGames, READY_GAMES, useHiddenGames } from '../games';
import { colors, radius, type } from '../theme';

const LAST_BACKUP_KEY = 'settings:lastBackup';
/** Preferences saved with the backup, by the name they have in the file. */
const PREFERENCES = { binderSort: 'settings:binderSort', priceSource: 'settings:priceSource', magicExtras: 'search:magic:extras', priceAlert: ALERT_KEY } as const;

const count = (value: number, one: string, many: string) => `${value.toLocaleString('it-IT')} ${value === 1 ? one : many}`;
const day = (iso: string) => (Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }));

async function backupFile(db: SQLiteDatabase, hidden: ReadonlySet<GameId> | null): Promise<ExportFile> {
  const settings: BackupSettings = { hiddenGames: [...(hidden ?? [])] };
  for (const [name, key] of Object.entries(PREFERENCES)) settings[name as keyof typeof PREFERENCES] = (await Storage.getItem(key)) ?? undefined;
  return { name: `wonderbinder-backup-${fileDay()}.json`, mimeType: 'application/json', content: await createBackup(db, settings) };
}

async function csvFile(db: SQLiteDatabase): Promise<ExportFile> {
  const cards = await listCards(db);
  // Oldest first: the last one stays.
  const prices = new Map((await listPriceHistory(db)).map((point) => [point.cardId, point.price]));
  const groupsOf = new Map<number, string[]>();
  for (const { id: game } of READY_GAMES) {
    const contents = await listGroupContents(db, game);
    for (const group of await listGroups(db, game)) {
      const ids = new Set([...(contents.get(group.id)?.values() ?? [])].flatMap((section) => [...section.keys()]));
      for (const id of ids) groupsOf.set(id, [...(groupsOf.get(id) ?? []), group.name]);
    }
  }
  return { name: `wonderbinder-carte-${fileDay()}.csv`, mimeType: 'text/csv', content: cardsCsv(cards, prices, groupsOf) };
}

function PanelButton({ label, onPress, busy, main = false }: { label: string; onPress: () => unknown; busy: boolean; main?: boolean }) {
  return (
    <Pressable onPress={() => void onPress()} disabled={busy} accessibilityRole="button" style={({ pressed }) => [styles.button, main && styles.main, (pressed || busy) && styles.pressed]}>
      <Text style={[styles.buttonText, main && styles.mainText]}>{label}</Text>
    </Pressable>
  );
}

/** Exports and restores the collection. */
export function BackupPanel() {
  const db = useSQLiteContext();
  const providers = useCatalogProviders();
  const hidden = useHiddenGames();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [status, setStatus] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const [missingImages, setMissingImages] = useState(0);

  const countImages = useCallback(() => cardsWithoutImage(db).then((cards) => setMissingImages(cards.length)).catch(() => undefined), [db]);
  useEffect(() => {
    void Storage.getItem(LAST_BACKUP_KEY).then(setLast).catch(() => undefined);
    void countImages();
  }, [countImages]);

  /** One operation at a time, with its outcome under the buttons. */
  const run = async (work: () => Promise<string>) => {
    if (running.current) return;
    if (Platform.OS === 'web') { setStatus('Il backup funziona solo nell’app sul telefono.'); return; }
    running.current = true;
    setBusy(true);
    setStatus('');
    try {
      setStatus(await work());
    } catch (error) {
      console.warn('Backup failed', error);
      setStatus(error instanceof Error && /backup/i.test(error.message) ? error.message : 'Operazione non riuscita. Riprova.');
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const markDone = async () => {
    const now = new Date().toISOString();
    setLast(now);
    await Storage.setItem(LAST_BACKUP_KEY, now).catch(() => undefined);
  };

  const exportTo = (way: 'share' | 'save', make: () => Promise<ExportFile>, isBackup: boolean) => run(async () => {
    const file = await make();
    if (way === 'share') {
      // Android does not say whether the file was really sent: only a saved file counts as a backup made.
      await shareFile(file);
      return '';
    }
    if (!(await saveFile(file))) return '';
    if (isBackup) await markDone();
    return `Salvato: ${file.name}`;
  });

  const loadImages = async () => {
    const missing = await downloadMissingImages(db, providers, (done, total) => setStatus(`Scarico le immagini: ${done} di ${total}…`));
    await countImages();
    return missing;
  };

  const restore = (backup: Backup) => run(async () => {
    setStatus('Ripristino in corso…');
    await restoreBackup(db, backup, restoredImage);
    // The collection is back: what follows is extra and must not look like a failed restore.
    const summary = backupSummary(backup);
    const done = `Ripristinate ${count(summary.copies, 'carta', 'carte')} e ${count(summary.groups, 'raccolta', 'raccolte')}.`;
    try {
      const { hiddenGames, ...preferences } = backup.settings;
      if (hiddenGames) await chooseGames(READY_GAMES.map((game) => game.id).filter((id) => !hiddenGames.includes(id)));
      for (const [name, key] of Object.entries(PREFERENCES)) {
        const value = preferences[name as keyof typeof PREFERENCES];
        if (value !== undefined) await Storage.setItem(key, value);
      }
      await deleteUnusedImages(db);
      const missing = await loadImages();
      return missing ? `${done} ${count(missing, 'immagine non trovata', 'immagini non trovate')}: puoi riprovare più tardi.` : done;
    } catch (error) {
      console.warn('Restore finished without extras', error);
      return `${done} Alcune immagini o preferenze non sono tornate.`;
    }
  });

  const chooseBackup = () => run(async () => {
    const content = await pickTextFile();
    if (content === null) return '';
    const backup = readBackup(content);
    const summary = backupSummary(backup);
    const current = (await listCards(db)).reduce((sum, card) => sum + card.quantity, 0);
    const made = day(backup.createdAt);
    Alert.alert(
      'Ripristinare questo backup?',
      `${made ? `Backup del ${made}: ` : 'Il backup contiene '}${count(summary.copies, 'carta', 'carte')} e ${count(summary.groups, 'raccolta', 'raccolte')}.\n\n${current ? `Sostituisce tutto quello che c’è ora nell’app (${count(current, 'carta', 'carte')}). Non si può annullare.` : 'Ora l’app è vuota.'}`,
      [{ text: 'Annulla', style: 'cancel' }, { text: 'Ripristina', style: current ? 'destructive' : 'default', onPress: () => void restore(backup) }],
    );
    return '';
  });

  const lastDay = last && day(last);
  const backup = () => backupFile(db, hidden);
  const table = () => csvFile(db);

  return (
    <View style={styles.panel}>
      <Text style={styles.title}>Backup completo</Text>
      <Text style={type.caption}>Carte, raccolte, deck, storico dei prezzi e preferenze in un file da cui ripristinare tutto. Il token CardTrader non è incluso. {lastDay ? `Ultimo salvato sul telefono: ${lastDay}.` : 'Tienine una copia fuori dal telefono, per esempio su Drive.'}</Text>
      <View style={styles.row}>
        <PanelButton label="Condividi" onPress={() => exportTo('share', backup, true)} busy={busy} main />
        <PanelButton label="Salva in una cartella" onPress={() => exportTo('save', backup, true)} busy={busy} />
      </View>
      <View style={styles.row}><PanelButton label="Ripristina da un backup" onPress={chooseBackup} busy={busy} /></View>

      <Text style={[styles.title, styles.divider]}>Tabella per Excel</Text>
      <Text style={type.caption}>Un file CSV con le carte che hai, le copie e l’ultimo prezzo. Serve per consultarle, non per ripristinare.</Text>
      <View style={styles.row}>
        <PanelButton label="Condividi" onPress={() => exportTo('share', table, false)} busy={busy} />
        <PanelButton label="Salva in una cartella" onPress={() => exportTo('save', table, false)} busy={busy} />
      </View>

      {missingImages > 0 && !busy && <View style={[styles.row, styles.divider]}>
        <PanelButton label={`Scarica ${count(missingImages, 'immagine mancante', 'immagini mancanti')}`} onPress={() => run(async () => ((await loadImages()) ? 'Alcune immagini non sono state trovate.' : 'Immagini scaricate.'))} busy={busy} />
      </View>}
      {busy || status ? <View style={styles.statusRow}>
        {busy && <ActivityIndicator color={colors.text} />}
        {status ? <Text style={styles.status} accessibilityLiveRegion="polite">{status}</Text> : null}
      </View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { padding: 16, gap: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 15, fontWeight: '800' },
  divider: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14 },
  row: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, minHeight: 46, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.text, fontSize: 14, fontWeight: '800', textAlign: 'center' },
  main: { backgroundColor: colors.accent, borderColor: colors.accent },
  mainText: { color: colors.accentInk },
  pressed: { opacity: 0.6 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  status: { ...type.caption, color: colors.textSecondary, flexShrink: 1 },
});
