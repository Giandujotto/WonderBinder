import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Chip } from '../ui';
import { Dropdown } from '../Dropdown';
import { type } from '../../theme';

/** A filter with few values (rarity, colour, sort order): a row of chips. */
export function FilterRow({ label, value, onChange, options, color, hideAll }: {
  label: string; value: string; onChange: (v: string) => void;
  options: { value?: string; id?: string; label: string }[]; color: string; hideAll?: boolean;
}) {
  if (!options.length) return null;
  const choices = options.map((option) => ({ value: option.value ?? option.id ?? '', label: option.label }));
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterOptions}>
        {(hideAll ? choices : [{ value: 'all', label: 'Tutti' }, ...choices]).map((option) => (
          <Chip key={option.value} label={option.label} active={value === option.value} color={color} onPress={() => onChange(option.value)} />
        ))}
      </ScrollView>
    </View>
  );
}

/** A filter with many values (sets, types): a compact menu instead of a row of chips. */
export function FilterMenu({ label, value, values, count, look, open, onToggle, onChange }: {
  label: string; value: string; values: string[]; count: (value: string) => number;
  /** Another text or a symbol for a value, e.g. the code of a set. */
  look?: (value: string) => { label?: string; icon?: string };
  open: boolean; onToggle: () => void; onChange: (value: string) => void;
}) {
  if (!values.length) return null;
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <Dropdown
        value={value === 'all' ? 'Tutti' : look?.(value).label ?? value}
        icon={value === 'all' ? undefined : look?.(value).icon}
        open={open}
        onToggle={onToggle}
        options={[
          { key: 'all', label: 'Tutti', active: value === 'all', onPress: () => onChange('all') },
          ...values.map((option) => ({ key: option, label: option, ...look?.(option), meta: String(count(option)), active: option === value, onPress: () => onChange(option) })),
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  filterRow: { gap: 8 },
  filterLabel: { ...type.label },
  filterOptions: { gap: 8 },
});
