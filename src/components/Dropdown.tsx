import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { normalizeText } from '../catalog/cache';
import { colors, radius } from '../theme';
import { SetSymbol } from './SetSymbol';

export type DropdownOption = { key: string; label: string; meta?: string; /** Symbol of a set. */ icon?: string; active: boolean; onPress: () => void };

/** Longer lists can be searched, and are drawn a piece at a time: a basic land is in hundreds of sets. */
const SEARCH_FROM = 15;
const PIECE = 40;

/** A field that opens a short list of choices under itself. */
export function Dropdown({ value, meta, icon, open, onToggle, options }: {
  value: string;
  meta?: string;
  icon?: string;
  open: boolean;
  onToggle: () => void;
  options: DropdownOption[];
}) {
  return (
    <View>
      <Pressable style={styles.dropdown} onPress={onToggle} accessibilityRole="button">
        <SetSymbol uri={icon} size={18} color={colors.text} />
        <Text style={styles.dropdownValue} numberOfLines={1}>{value}</Text>
        {meta ? <Text style={styles.dropdownMeta}>{meta}</Text> : null}
        <Text style={styles.dropdownArrow}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      {open && <Options options={options} />}
    </View>
  );
}

function Options({ options }: { options: DropdownOption[] }) {
  const [query, setQuery] = useState('');
  const [drawn, setDrawn] = useState(PIECE);
  const words = normalizeText(query).split(/\s+/).filter(Boolean);
  const found = words.length ? options.filter((option) => { const text = normalizeText(`${option.label} ${option.meta ?? ''}`); return words.every((word) => text.includes(word)); }) : options;
  return (
    <>
      {options.length >= SEARCH_FROM && (
        <TextInput value={query} onChangeText={(text) => { setQuery(text); setDrawn(PIECE); }} placeholder="Cerca per nome, codice o anno" placeholderTextColor={colors.muted} autoCorrect={false} style={styles.search} accessibilityLabel="Cerca nell’elenco" />
      )}
      <ScrollView
        style={styles.dropdownList}
        nestedScrollEnabled
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          if (drawn < found.length && contentOffset.y + layoutMeasurement.height > contentSize.height - 400) setDrawn(drawn + PIECE);
        }}
      >
        {found.slice(0, drawn).map((option) => (
          <Pressable key={option.key} onPress={option.onPress} style={({ pressed }) => [styles.dropdownOption, pressed && styles.pressed]}>
            <SetSymbol uri={option.icon} size={18} />
            <Text style={[styles.dropdownOptionText, option.active && styles.dropdownOptionActive]} numberOfLines={2}>{option.label}</Text>
            {option.meta ? <Text style={styles.dropdownMeta}>{option.meta}</Text> : null}
          </Pressable>
        ))}
        {!found.length && <Text style={styles.none}>Nessun risultato.</Text>}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  dropdown: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12 },
  dropdownValue: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  dropdownMeta: { color: colors.muted, fontSize: 12 },
  dropdownArrow: { color: colors.textSecondary, fontSize: 14 },
  search: { minHeight: 44, marginTop: 6, color: colors.text, fontSize: 14, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12 },
  none: { color: colors.muted, fontSize: 13, padding: 12 },
  dropdownList: { marginTop: 6, maxHeight: 230, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  dropdownOption: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  dropdownOptionText: { flex: 1, color: colors.textSecondary, fontSize: 14 },
  dropdownOptionActive: { color: colors.text, fontWeight: '800' },
});
