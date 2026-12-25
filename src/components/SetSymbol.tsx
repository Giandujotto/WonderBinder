import { Image } from 'expo-image';
import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { codeBeside, type SetMark } from '../catalog/setMarks';
import { imageSource } from '../net';
import { colors } from '../theme';

/** The symbol of a Magic set, tinted to be seen on the dark background. Nothing for the other games. */
export function SetSymbol({ uri, size = 16, color = colors.textSecondary }: { uri?: string; size?: number; color?: string }) {
  if (!uri) return null;
  return <Image source={imageSource(uri)} style={{ width: size, height: size }} contentFit="contain" tintColor={color} cachePolicy="memory-disk" accessible={false} />;
}

/** One line: symbol, set, code, number and the rest. Only the name of the set is cut when it is long. */
export function SetLine({ name, mark, number, rest, style }: { name: string | null; mark?: SetMark; number: string | null; rest: (string | null | undefined)[]; style: StyleProp<TextStyle> }) {
  const code = name ? codeBeside(mark?.code, number) : undefined;
  const tail = [number, ...rest].filter(Boolean).join(' · ');
  return (
    <View style={styles.row}>
      {mark?.icon ? <View style={styles.symbol}><SetSymbol uri={mark.icon} size={14} /></View> : null}
      <Text style={[style, styles.name]} numberOfLines={1}>{name ?? 'Set non indicato'}</Text>
      <Text style={[style, styles.tail]} numberOfLines={1}>{`${code ? ` (${code})` : ''}${tail ? ` · ${tail}` : ''}`}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  symbol: { marginRight: 5 },
  name: { flexShrink: 1, minWidth: 0 },
  tail: { flexShrink: 0 },
});
