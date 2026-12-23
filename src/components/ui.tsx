import type { ReactNode } from 'react';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { router } from 'expo-router';
import type { Game, GameLook } from '../db/cards';
import { imageFade, imageSource } from '../net';
import { useLocalImage } from '../imageCache';
import { CARD_RATIO, colors, radius, type } from '../theme';

export function ScreenHeader({ eyebrow, title, right, onBack }: { eyebrow?: string; title: string; right?: ReactNode; onBack?: () => void }) {
  return (
    <View style={styles.header}>
      <IconButton label="‹" accessibilityLabel="Torna indietro" onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))} large />
      <View style={styles.headerCopy}>
        {eyebrow ? <Text style={type.eyebrow}>{eyebrow}</Text> : null}
        <Text style={styles.headerTitle} numberOfLines={1}>{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function IconButton({ label, onPress, accessibilityLabel, large, tint }: { label: string; onPress: () => void; accessibilityLabel: string; large?: boolean; tint?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}
    >
      <Text style={[styles.iconButtonText, large && styles.iconButtonTextLarge, tint ? { color: tint } : null]}>{label}</Text>
    </Pressable>
  );
}

/** A camera drawn with plain views: symbols like "◎" are unclear and change from phone to phone. */
export function CameraIcon({ color, size = 20 }: { color: string; size?: number }) {
  const line = Math.max(1.5, size * 0.1);
  return (
    <View style={{ width: size, height: size * 0.84 }} accessible={false}>
      <View style={{ position: 'absolute', top: 0, left: size * 0.31, width: size * 0.38, height: size * 0.18, borderTopLeftRadius: size * 0.09, borderTopRightRadius: size * 0.09, backgroundColor: color }} />
      <View style={{ position: 'absolute', top: size * 0.14, width: size, height: size * 0.7, borderRadius: size * 0.16, borderWidth: line, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: size * 0.36, height: size * 0.36, borderRadius: size * 0.18, borderWidth: line, borderColor: color }} />
      </View>
    </View>
  );
}

/** A cross drawn with plain views: as text it sits on the font's baseline, never quite in the middle. */
export function CloseIcon({ color, size = 18 }: { color: string; size?: number }) {
  const bar = { position: 'absolute' as const, top: size / 2 - 1, left: 0, width: size, height: 2, borderRadius: 1, backgroundColor: color };
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <View style={[bar, { transform: [{ rotate: '45deg' }] }]} />
      <View style={[bar, { transform: [{ rotate: '-45deg' }] }]} />
    </View>
  );
}

/** A lightning bolt made of two triangles, each the mirror of the other around the centre. */
export function BoltIcon({ color, size = 20 }: { color: string; size?: number }) {
  const width = size * 0.4;
  const height = size * 0.56;
  const triangle = { position: 'absolute' as const, width: 0, height: 0, borderColor: 'transparent' };
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <View style={[triangle, { top: 0, left: size * 0.18, borderBottomWidth: height, borderBottomColor: color, borderLeftWidth: width }]} />
      <View style={[triangle, { bottom: 0, right: size * 0.18, borderTopWidth: height, borderTopColor: color, borderRightWidth: width }]} />
    </View>
  );
}

/** Opens the scanner, with the same look everywhere: camera and label. */
export function ScanButton({ label = 'Scansiona', accessibilityLabel, color, onPress, style }: { label?: string; accessibilityLabel?: string; color: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      hitSlop={6}
      style={({ pressed }) => [styles.scanButton, { backgroundColor: color }, style, pressed && styles.pressed]}
    >
      <CameraIcon color={colors.accentInk} />
      <Text style={styles.scanButtonText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, active, onPress, color = colors.accent }: { label: string; active: boolean; onPress: () => void; color?: string }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      style={({ pressed }) => [styles.chip, active && { backgroundColor: `${color}22`, borderColor: color }, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, active && { color }]}>{label}</Text>
    </Pressable>
  );
}

/** Original stand-in artwork for a game: a framed "card back" in the game's colours. */
export function GameEmblem({ game, width, style }: { game: GameLook; width: number; style?: StyleProp<ViewStyle> }) {
  const height = Math.round(width / CARD_RATIO);
  return (
    <View style={[styles.emblem, { width, height, backgroundColor: game.surface, borderColor: `${game.color}66` }, style]}>
      <View style={[styles.emblemInner, { borderColor: `${game.color}33` }]}>
        <View style={[styles.emblemRing, { width: width * 0.52, height: width * 0.52, borderRadius: width, borderColor: `${game.color}55`, backgroundColor: `${game.color}14` }]}>
          <Text style={{ color: game.color, fontSize: width * 0.26, fontWeight: '800' }}>{game.symbol}</Text>
        </View>
        <Text style={[styles.emblemLabel, { color: `${game.color}CC`, fontSize: Math.max(8, width * 0.09) }]}>{game.shortLabel}</Text>
      </View>
    </View>
  );
}

/** Card artwork with the game emblem as fallback, always at real card proportions. */
export function CardArt({ uri, game, width, style }: { uri: string | null | undefined; game: Game; width: number; style?: StyleProp<ViewStyle> }) {
  // Some catalogs (YGOPRODeck) are shown from a copy downloaded once; null while it downloads.
  const shown = useLocalImage(uri);
  if (!uri) return <GameEmblem game={game} width={width} style={style} />;
  return (
    <View style={[styles.art, { width, height: Math.round(width / CARD_RATIO), backgroundColor: game.surface }, style]}>
      {shown ? <Image
          source={imageSource(shown)}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          // Kept in memory and on disk: scrolling back through the binder shows images at once.
          cachePolicy="memory-disk"
          transition={imageFade(120)}
          recyclingKey={shown}
        /> : null}
    </View>
  );
}

export function SectionLabel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.sectionLabel, style]}><Text style={type.eyebrow}>{children}</Text></View>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 8, paddingBottom: 18 },
  headerCopy: { flex: 1, minWidth: 0 },
  headerTitle: { ...type.heading, marginTop: 2 },
  iconButton: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  iconButtonText: { color: colors.text, fontSize: 18, fontWeight: '700' },
  iconButtonTextLarge: { fontSize: 30, lineHeight: 32, marginTop: -3 },
  scanButton: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  scanButtonText: { color: colors.accentInk, fontSize: 15, fontWeight: '800' },
  pressed: { opacity: 0.7 },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  chipText: { color: colors.textSecondary, fontSize: 13, fontWeight: '700' },
  emblem: { borderRadius: 10, borderWidth: 1.5, padding: 5, overflow: 'hidden' },
  emblemInner: { flex: 1, borderRadius: 7, borderWidth: 1, alignItems: 'center', justifyContent: 'center', gap: 6 },
  emblemRing: { borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  emblemLabel: { fontWeight: '900', letterSpacing: 1.5 },
  art: { borderRadius: 8, overflow: 'hidden' },
  sectionLabel: { marginBottom: 10 },
});
