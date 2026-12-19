import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  deleteCardTraderToken,
  getCardTraderToken,
  saveCardTraderToken,
  verifyCardTraderToken,
} from '../catalog/cardtrader';
import {
  deleteApiTcgKey,
  getApiTcgKey,
  saveApiTcgKey,
  verifyApiTcgKey,
} from '../catalog/apitcg';

const COLORS = {
  background: '#22242A',
  surface: '#2C2F36',
  border: '#3D4048',
  text: '#E2DFD8',
  muted: '#A5A39F',
  accent: '#9ABBB2',
  danger: '#D7A19A',
};

export default function CardTraderScreen() {
  const [token, setToken] = useState('');
  const [configured, setConfigured] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [apiTcgKey, setApiTcgKey] = useState('');
  const [apiTcgConfigured, setApiTcgConfigured] = useState(false);
  const [apiTcgBusy, setApiTcgBusy] = useState(false);
  const [apiTcgStatus, setApiTcgStatus] = useState('');

  useEffect(() => {
    let active = true;
    void Promise.all([getCardTraderToken(), getApiTcgKey()])
      .then(([storedToken, storedKey]) => {
        if (!active) return;
        setConfigured(Boolean(storedToken));
        setApiTcgConfigured(Boolean(storedKey));
      })
      .catch(() => {
        if (active) setStatus('Impossibile leggere una o più chiavi salvate.');
      });
    return () => { active = false; };
  }, []);

  const saveAndVerify = async () => {
    setBusy(true);
    setStatus('Salvataggio sul dispositivo...');
    try {
      await saveCardTraderToken(token);
      setConfigured(true);
      setToken('');
      setStatus('Token salvato. Verifico l’accesso a CardTrader...');
      const result = await verifyCardTraderToken(token);
      setStatus(result.ok
        ? 'Token salvato e verificato. I prezzi vengono caricati nei raccoglitori.'
        : `Token salvato, ma verifica non riuscita: ${result.message}`);
    } catch {
      setStatus('Salvataggio non riuscito. Controlla lo spazio sicuro del dispositivo e riprova.');
    } finally {
      setBusy(false);
    }
  };

  const removeToken = async () => {
    setBusy(true);
    try {
      await deleteCardTraderToken();
      setToken('');
      setConfigured(false);
      setStatus('Token rimosso dal dispositivo.');
    } catch {
      setStatus('Non è stato possibile rimuovere il token.');
    } finally {
      setBusy(false);
    }
  };

  const saveAndVerifyApiTcgKey = async () => {
    setApiTcgBusy(true);
    setApiTcgStatus('Salvataggio sul dispositivo...');
    try {
      await saveApiTcgKey(apiTcgKey);
      setApiTcgConfigured(true);
      setApiTcgKey('');
      setApiTcgStatus('Key salvata. Verifico l’accesso ad API TCG...');
      const result = await verifyApiTcgKey(apiTcgKey);
      setApiTcgStatus(result.ok
        ? 'Key salvata e verificata. La userò per i cataloghi dei quattro giochi.'
        : `Key salvata, ma verifica non riuscita: ${result.message}`);
    } catch {
      setApiTcgStatus('Salvataggio non riuscito. Controlla lo spazio sicuro del dispositivo e riprova.');
    } finally {
      setApiTcgBusy(false);
    }
  };

  const removeApiTcgKey = async () => {
    setApiTcgBusy(true);
    try {
      await deleteApiTcgKey();
      setApiTcgKey('');
      setApiTcgConfigured(false);
      setApiTcgStatus('Key API TCG rimossa dal dispositivo.');
    } catch {
      setApiTcgStatus('Non è stato possibile rimuovere la key API TCG.');
    } finally {
      setApiTcgBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Torna indietro"
          >
            <Text style={styles.backText}>←</Text>
          </Pressable>
          <View>
            <Text style={styles.eyebrow}>INTEGRAZIONI</Text>
            <Text style={styles.title}>API e cataloghi</Text>
          </View>
        </View>

        <View style={styles.panel}>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, configured ? styles.statusOn : styles.statusOff]} />
            <Text style={styles.statusText}>{configured ? 'Token configurato' : 'Token non configurato'}</Text>
          </View>

          <Text style={styles.label}>Token Bearer</Text>
          <TextInput
            value={token}
            onChangeText={setToken}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!busy}
            placeholder={configured ? 'Token salvato su questo dispositivo' : 'Incolla il token personale'}
            placeholderTextColor="#77777B"
            style={styles.input}
          />

          <Pressable
            onPress={() => void saveAndVerify()}
            disabled={busy || token.trim().length === 0}
            style={({ pressed }) => [styles.primaryButton, (busy || token.trim().length === 0) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>{busy ? 'Attendi...' : 'Verifica e salva'}</Text>
          </Pressable>

          {configured && (
            <Pressable
              onPress={() => void removeToken()}
              disabled={busy}
              style={({ pressed }) => [styles.dangerButton, pressed && styles.pressed]}
            >
              <Text style={styles.dangerButtonText}>Rimuovi token</Text>
            </Pressable>
          )}

          {status !== '' && <Text style={styles.statusMessage}>{status}</Text>}
        </View>

        <View style={styles.panel}>
          <View style={styles.statusRow}>
            <View style={[styles.statusDot, apiTcgConfigured ? styles.statusOn : styles.statusOff]} />
            <Text style={styles.statusText}>{apiTcgConfigured ? 'API TCG configurata' : 'API TCG non configurata'}</Text>
          </View>

          <Text style={styles.label}>API key API TCG</Text>
          <TextInput
            value={apiTcgKey}
            onChangeText={setApiTcgKey}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            editable={!apiTcgBusy}
            placeholder={apiTcgConfigured ? 'Key salvata su questo dispositivo' : 'Incolla la key API TCG'}
            placeholderTextColor="#77777B"
            style={styles.input}
          />

          <Pressable
            onPress={() => void saveAndVerifyApiTcgKey()}
            disabled={apiTcgBusy || apiTcgKey.trim().length === 0}
            style={({ pressed }) => [styles.primaryButton, (apiTcgBusy || apiTcgKey.trim().length === 0) && styles.disabled, pressed && styles.pressed]}
          >
            <Text style={styles.primaryButtonText}>{apiTcgBusy ? 'Attendi...' : 'Verifica e salva key'}</Text>
          </Pressable>

          {apiTcgConfigured && (
            <Pressable
              onPress={() => void removeApiTcgKey()}
              disabled={apiTcgBusy}
              style={({ pressed }) => [styles.dangerButton, pressed && styles.pressed]}
            >
              <Text style={styles.dangerButtonText}>Rimuovi key API TCG</Text>
            </Pressable>
          )}

          {apiTcgStatus !== '' && <Text style={styles.statusMessage}>{apiTcgStatus}</Text>}
        </View>

        <Text style={styles.notice}>Su Android entrambe le credenziali sono conservate cifrate nel SecureStore. Nel browser vengono salvate nel profilo locale del browser; non sono copiate nel database o nel codice sorgente.</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  content: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 16, paddingBottom: 22 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingBottom: 20, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  backButton: { width: 42, height: 42, borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface, alignItems: 'center', justifyContent: 'center' },
  backText: { color: COLORS.text, fontSize: 20, fontWeight: '800' },
  eyebrow: { color: COLORS.muted, fontSize: 8, fontWeight: '800', letterSpacing: 1.5 },
  title: { color: COLORS.text, fontSize: 24, fontWeight: '800', marginTop: 4 },
  panel: { marginTop: 24, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface, padding: 16 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 20 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusOn: { backgroundColor: COLORS.accent },
  statusOff: { backgroundColor: COLORS.muted },
  statusText: { color: COLORS.text, fontSize: 13, fontWeight: '700' },
  label: { color: COLORS.muted, fontSize: 10, fontWeight: '800', marginBottom: 8 },
  input: { height: 48, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.background, color: COLORS.text, paddingHorizontal: 13, fontSize: 13 },
  primaryButton: { height: 48, borderRadius: 8, backgroundColor: COLORS.accent, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  primaryButtonText: { color: '#1F2927', fontSize: 13, fontWeight: '900' },
  dangerButton: { height: 44, borderRadius: 8, borderWidth: 1, borderColor: COLORS.danger, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  dangerButtonText: { color: COLORS.danger, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.78 },
  statusMessage: { color: COLORS.muted, fontSize: 12, lineHeight: 18, marginTop: 14 },
  notice: { color: '#77777B', fontSize: 9, lineHeight: 15, marginTop: 16 },
});
