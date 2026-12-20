import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CardGroup, GroupKind } from '../db/groups';
import { colors, radius, type } from '../theme';
import { Chip } from './ui';

export const groupLabel = (group: CardGroup) => `${group.kind === 'deck' ? '◆ ' : ''}${group.name}`;

type FormValue = { name: string; kind: GroupKind };

/** Name and kind of a deck or group, with save, cancel and (when editing) delete in two steps. */
export function GroupForm({ initial, color, submitLabel, onSubmit, onCancel, onDelete }: {
  initial?: FormValue;
  color: string;
  submitLabel: string;
  onSubmit: (value: FormValue) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [kind, setKind] = useState<GroupKind>(initial?.kind ?? 'deck');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const valid = name.trim().length > 0;
  return (
    <View style={styles.panel}>
      <Text style={type.label}>Nome</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder="Es. Deck Elfi, Da scambiare"
        placeholderTextColor={colors.muted}
        style={styles.input}
        autoFocus={!initial}
        returnKeyType="done"
        onSubmitEditing={() => valid && onSubmit({ name, kind })}
        maxLength={40}
      />
      <View style={styles.row}>
        <Chip label="◆ Deck" active={kind === 'deck'} color={color} onPress={() => setKind('deck')} />
        <Chip label="Gruppo" active={kind === 'group'} color={color} onPress={() => setKind('group')} />
      </View>
      <Text style={type.caption}>
        {kind === 'deck' ? 'Nel deck indichi le copie che servono: l’app ti dice quante ne mancano.' : 'Un gruppo libero per raccogliere carte come vuoi.'}
      </Text>
      <View style={styles.row}>
        <Pressable
          onPress={() => valid && onSubmit({ name, kind })}
          disabled={!valid}
          style={({ pressed }) => [styles.primary, { backgroundColor: color }, !valid && styles.disabled, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Text style={styles.primaryText}>{submitLabel}</Text>
        </Pressable>
        <Chip label="Annulla" active={false} onPress={onCancel} />
        {onDelete && (
          <Pressable
            onPress={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
            style={({ pressed }) => [styles.delete, confirmDelete && styles.deleteConfirm, pressed && styles.pressed]}
            accessibilityRole="button"
          >
            <Text style={[styles.deleteText, confirmDelete && styles.deleteConfirmText]}>{confirmDelete ? 'Conferma elimina' : 'Elimina'}</Text>
          </Pressable>
        )}
      </View>
      {confirmDelete && <Text style={type.caption}>Le carte restano nel raccoglitore: sparisce solo il {kind === 'deck' ? 'deck' : 'gruppo'}.</Text>}
    </View>
  );
}

/** "Tutte", one chip per deck or group, and "+ Nuovo"; with a group open, "✎" edits it. */
export function GroupBar({ groups, activeId, color, onSelect, onCreate, onUpdate, onDelete }: {
  groups: CardGroup[];
  activeId: number | null;
  color: string;
  onSelect: (id: number | null) => void;
  onCreate: (value: FormValue) => void;
  onUpdate: (id: number, value: FormValue) => void;
  onDelete: (id: number) => void;
}) {
  const [form, setForm] = useState<'new' | 'edit' | null>(null);
  const active = groups.find((group) => group.id === activeId);
  return (
    <View style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <Chip label="Tutte" active={activeId === null} color={color} onPress={() => { onSelect(null); setForm(null); }} />
        {groups.map((group) => (
          <Chip key={group.id} label={groupLabel(group)} active={group.id === activeId} color={color} onPress={() => { onSelect(group.id); setForm(null); }} />
        ))}
        {active && <Chip label="✎" active={form === 'edit'} color={color} onPress={() => setForm(form === 'edit' ? null : 'edit')} />}
        <Chip label="＋ Nuovo" active={form === 'new'} color={color} onPress={() => setForm(form === 'new' ? null : 'new')} />
      </ScrollView>
      {form === 'new' && (
        <GroupForm color={color} submitLabel="Crea" onCancel={() => setForm(null)} onSubmit={(value) => { onCreate(value); setForm(null); }} />
      )}
      {form === 'edit' && active && (
        <GroupForm
          key={active.id}
          initial={{ name: active.name, kind: active.kind }}
          color={color}
          submitLabel="Salva"
          onCancel={() => setForm(null)}
          onSubmit={(value) => { onUpdate(active.id, value); setForm(null); }}
          onDelete={() => { onDelete(active.id); setForm(null); }}
        />
      )}
    </View>
  );
}

/** Where to put the selected cards: an existing deck or group, or a new one. */
export function AddToGroupPanel({ groups, color, count, onChoose, onCreate, onCancel }: {
  groups: CardGroup[];
  color: string;
  count: number;
  onChoose: (id: number) => void;
  onCreate: (value: FormValue) => void;
  onCancel: () => void;
}) {
  const [creating, setCreating] = useState(groups.length === 0);
  if (creating) {
    return (
      <GroupForm
        color={color}
        submitLabel={`Crea e aggiungi ${count}`}
        onSubmit={onCreate}
        onCancel={() => (groups.length ? setCreating(false) : onCancel())}
      />
    );
  }
  return (
    <View style={styles.panel}>
      <Text style={type.label}>Aggiungi {count} {count === 1 ? 'carta' : 'carte'} a…</Text>
      <View style={styles.wrap}>
        {groups.map((group) => <Chip key={group.id} label={groupLabel(group)} active={false} color={color} onPress={() => onChoose(group.id)} />)}
        <Chip label="＋ Nuovo" active={false} color={color} onPress={() => setCreating(true)} />
      </View>
      <View style={styles.row}><Chip label="Annulla" active={false} onPress={onCancel} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 10, marginBottom: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  panel: { gap: 10, padding: 14, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, marginBottom: 14 },
  input: { minHeight: 44, color: colors.text, fontSize: 15, paddingHorizontal: 12, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  primary: { minHeight: 36, paddingHorizontal: 16, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  primaryText: { color: colors.accentInk, fontSize: 13, fontWeight: '900' },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.75 },
  delete: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.danger, alignItems: 'center', justifyContent: 'center', marginLeft: 'auto' },
  deleteConfirm: { backgroundColor: '#E0605A', borderColor: '#E0605A' },
  deleteText: { color: colors.danger, fontSize: 13, fontWeight: '800' },
  deleteConfirmText: { color: '#1A0B0A' },
});
