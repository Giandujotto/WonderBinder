import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { CardGroup, GroupSection } from '../db/groups';
import { colors, radius, type } from '../theme';
import { Chip } from './ui';

export const groupLabel = (group: CardGroup) => group.name;

type FormValue = { name: string };

/** Name of a collection or section, with save, cancel and (when editing) delete in two steps. */
export function GroupForm({ initial, color, submitLabel, onSubmit, onCancel, onDelete, placeholder = 'Es. Deck Elfi, Da scambiare', deleteNote = 'Le carte restano nel raccoglitore: sparisce solo la raccolta.' }: {
  initial?: FormValue;
  placeholder?: string;
  deleteNote?: string;
  color: string;
  submitLabel: string;
  onSubmit: (value: FormValue) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const valid = name.trim().length > 0;
  return (
    <View style={styles.panel}>
      <Text style={type.label}>Nome</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={styles.input}
        autoFocus={!initial}
        returnKeyType="done"
        onSubmitEditing={() => valid && onSubmit({ name })}
        maxLength={40}
      />
      <View style={styles.row}>
        <Pressable
          onPress={() => valid && onSubmit({ name })}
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
      {confirmDelete && <Text style={type.caption}>{deleteNote}</Text>}
    </View>
  );
}

/** "Tutte", one chip per collection, and "+ Nuova"; with a collection open, "✎" edits it. */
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
        <Chip label="＋ Raccolta" active={form === 'new'} color={color} onPress={() => setForm(form === 'new' ? null : 'new')} />
      </ScrollView>
      {form === 'new' && (
        <GroupForm color={color} submitLabel="Crea" onCancel={() => setForm(null)} onSubmit={(value) => { onCreate(value); setForm(null); }} />
      )}
      {form === 'edit' && active && (
        <GroupForm
          key={active.id}
          initial={{ name: active.name }}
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

/**
 * Inside an open collection: the main part, one chip per section ("Comandante", "Side list"…),
 * "✎" on the open section and "+ Sezione".
 */
export function SectionBar({ sections, activeId, mainId, counts, color, onSelect, onCreate, onRename, onDelete }: {
  sections: GroupSection[];
  activeId: number;
  mainId: number;
  /** Copies in each section, by section id. */
  counts: Map<number, number>;
  color: string;
  onSelect: (id: number) => void;
  onCreate: (name: string) => void;
  onRename: (id: number, name: string) => void;
  onDelete: (id: number) => void;
}) {
  const [form, setForm] = useState<'new' | 'edit' | null>(null);
  const active = sections.find((section) => section.id === activeId);
  const label = (name: string, id: number) => (counts.get(id) ? `${name} · ${counts.get(id)}` : name);
  return (
    <View style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        <Text style={styles.sectionsLabel}>SEZIONI</Text>
        <Chip label={label('Principale', mainId)} active={activeId === mainId} color={color} onPress={() => { onSelect(mainId); setForm(null); }} />
        {sections.map((section) => (
          <Chip key={section.id} label={label(section.name, section.id)} active={section.id === activeId} color={color} onPress={() => { onSelect(section.id); setForm(null); }} />
        ))}
        {active && <Chip label="✎" active={form === 'edit'} color={color} onPress={() => setForm(form === 'edit' ? null : 'edit')} />}
        <Chip label="＋ Sezione" active={form === 'new'} color={color} onPress={() => setForm(form === 'new' ? null : 'new')} />
      </ScrollView>
      {form === 'new' && (
        <GroupForm
          color={color}
          submitLabel="Crea sezione"
          placeholder="Es. Comandante, Side list, Maybe list"
          onCancel={() => setForm(null)}
          onSubmit={(value) => { onCreate(value.name); setForm(null); }}
        />
      )}
      {form === 'edit' && active && (
        <GroupForm
          key={active.id}
          initial={{ name: active.name }}
          color={color}
          submitLabel="Salva"
          placeholder="Nome della sezione"
          deleteNote="Le carte restano nel raccoglitore e nelle altre sezioni: sparisce solo questa lista."
          onCancel={() => setForm(null)}
          onSubmit={(value) => { onRename(active.id, value.name); setForm(null); }}
          onDelete={() => { onDelete(active.id); setForm(null); }}
        />
      )}
    </View>
  );
}

/** Where to put the selected cards: an existing collection, or a new one. */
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
        <Chip label="＋ Nuova raccolta" active={false} color={color} onPress={() => setCreating(true)} />
      </View>
      <View style={styles.row}><Chip label="Annulla" active={false} onPress={onCancel} /></View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: 10, marginBottom: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionsLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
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
