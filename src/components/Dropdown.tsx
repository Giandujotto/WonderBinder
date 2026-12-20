import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '../theme';

export type DropdownOption = { key: string; label: string; meta?: string; active: boolean; onPress: () => void };

/** A field that opens a short list of choices under itself. */
export function Dropdown({ value, meta, open, onToggle, options }: {
  value: string;
  meta?: string;
  open: boolean;
  onToggle: () => void;
  options: DropdownOption[];
}) {
  return (
    <View>
      <Pressable style={styles.dropdown} onPress={onToggle} accessibilityRole="button">
        <Text style={styles.dropdownValue} numberOfLines={1}>{value}</Text>
        {meta ? <Text style={styles.dropdownMeta}>{meta}</Text> : null}
        <Text style={styles.dropdownArrow}>{open ? '▴' : '▾'}</Text>
      </Pressable>
      {open && (
        <ScrollView style={styles.dropdownList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
          {options.map((option) => (
            <Pressable key={option.key} onPress={option.onPress} style={({ pressed }) => [styles.dropdownOption, pressed && styles.pressed]}>
              <Text style={[styles.dropdownOptionText, option.active && styles.dropdownOptionActive]} numberOfLines={2}>{option.label}</Text>
              {option.meta ? <Text style={styles.dropdownMeta}>{option.meta}</Text> : null}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  dropdown: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12 },
  dropdownValue: { flex: 1, color: colors.text, fontSize: 14, fontWeight: '700' },
  dropdownMeta: { color: colors.muted, fontSize: 12 },
  dropdownArrow: { color: colors.textSecondary, fontSize: 14 },
  dropdownList: { marginTop: 6, maxHeight: 230, backgroundColor: colors.background, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border },
  dropdownOption: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  dropdownOptionText: { flex: 1, color: colors.textSecondary, fontSize: 14 },
  dropdownOptionActive: { color: colors.text, fontWeight: '800' },
});
