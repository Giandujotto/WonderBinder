import { useEffect, useState } from 'react';
import { Image } from 'expo-image';
import { useSQLiteContext } from 'expo-sqlite';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { dataKeyOf, type CardData, type Legality } from '../catalog/cardData';
import { loadGameData } from '../catalog/gameData';
import type { BinderCard, Game } from '../db/cards';
import { FORMATS } from '../decks/rules';
import { useLocalImage } from '../imageCache';
import { imageFade, imageSource } from '../net';
import { CARD_RATIO, colors, radius, type } from '../theme';
import { Chip, CloseIcon, SectionLabel } from './ui';

type CardKey = Pick<BinderCard, 'game' | 'externalId' | 'source' | 'collectorNumber' | 'name'>;

/** Text, numbers and legality of a card; undefined while loading, null when the source has none. */
export function useCardData(card: CardKey | null): CardData | null | undefined {
  const db = useSQLiteContext();
  const key = card ? dataKeyOf(card) : null;
  const [loaded, setLoaded] = useState<{ key: string; data: CardData | null } | null>(null);
  useEffect(() => {
    if (!key || !card) return undefined;
    let active = true;
    loadGameData(db, [card])
      .then((found) => { if (active) setLoaded({ key, data: found.get(key) ?? null }); })
      .catch(() => { if (active) setLoaded({ key, data: null }); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for the card.
  }, [db, key]);
  if (!key) return null;
  return loaded?.key === key ? loaded.data : undefined;
}

const LEGALITY: Record<Legality, { label: string; color: string }> = {
  legal: { label: 'legale', color: colors.success },
  not_legal: { label: 'non legale', color: colors.muted },
  banned: { label: 'bandita', color: colors.danger },
  restricted: { label: 'max 1', color: '#F0CE7F' },
  limited: { label: 'max 1', color: '#F0CE7F' },
  semi: { label: 'max 2', color: '#F0CE7F' },
};

/** The rules text and where the card can be played. */
export function CardInfoPanel({ data, game }: { data: CardData | null | undefined; game: Game }) {
  if (data === undefined) return <ActivityIndicator color={game.color} style={styles.loading} />;
  if (!data) return null;
  const formats = FORMATS[game.id].filter((format) => data.legal?.[format.id]);
  if (!data.text && !data.stats?.length && !formats.length) return null;
  return (
    <View style={styles.block}>
      <SectionLabel>TESTO DELLA CARTA</SectionLabel>
      <View style={styles.panel}>
        {data.manaCost ? <Text style={styles.stat}>Costo <Text style={styles.statValue}>{data.manaCost}</Text></Text> : null}
        {data.stats?.length ? (
          <View style={styles.stats}>
            {data.stats.map(([label, value]) => <Text key={label} style={styles.stat}>{label} <Text style={styles.statValue}>{value}</Text></Text>)}
          </View>
        ) : null}
        {data.text ? <Text style={styles.text} selectable>{data.text}</Text> : null}
        {data.text && data.textLanguage === 'en' ? <Text style={type.caption}>Per questa versione il testo è disponibile solo in inglese.</Text> : null}
        {data.notWith?.length ? <Text style={type.caption}>Non può stare nello stesso mazzo con {data.notWith.join(', ')}.</Text> : null}
        {formats.length > 0 && (
          <View style={styles.formats}>
            {formats.map((format) => {
              const status = LEGALITY[data.legal?.[format.id] ?? 'not_legal'];
              return <Text key={format.id} style={styles.format}>{format.label} <Text style={{ color: status.color, fontWeight: '800' }}>{status.label}{format.id === 'genesys' && data.points ? ` · ${data.points} punti` : ''}</Text></Text>;
            })}
          </View>
        )}
      </View>
    </View>
  );
}

/** The card, or its artwork alone, as large as the screen allows. */
export function ArtViewer({ visible, onClose, name, imageUrl, data, game }: { visible: boolean; onClose: () => void; name: string; imageUrl: string | null | undefined; data: CardData | null | undefined; game: Game }) {
  const { width, height } = useWindowDimensions();
  const [shown, setShown] = useState<'card' | 'art' | 'back'>('card');
  const uri = shown === 'art' ? data?.art : shown === 'back' ? data?.back : data?.image ?? imageUrl;
  const local = useLocalImage(visible ? uri : null);
  const cardWidth = Math.min(width - 32, (height - 220) * CARD_RATIO);
  const close = () => { setShown('card'); onClose(); };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <SafeAreaView style={styles.viewer}>
        <View style={styles.viewerTop}>
          <Text style={styles.viewerName} numberOfLines={2}>{name}</Text>
          <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Chiudi" style={styles.close}><CloseIcon color={colors.text} /></Pressable>
        </View>
        <Pressable style={styles.viewerBody} onPress={close} accessibilityLabel="Chiudi l’immagine">
          {local
            ? <Image source={imageSource(local)} style={shown === 'art' ? { width: width - 32, height: Math.min(height - 220, width - 32) } : { width: cardWidth, height: cardWidth / CARD_RATIO, borderRadius: cardWidth * 0.045 }} contentFit="contain" transition={imageFade(150)} cachePolicy="memory-disk" />
            : <ActivityIndicator color={game.color} />}
        </Pressable>
        <View style={styles.viewerChoices}>
          {data?.art || data?.back ? <Chip label="Carta" active={shown === 'card'} color={game.color} onPress={() => setShown('card')} /> : null}
          {data?.back ? <Chip label="Retro" active={shown === 'back'} color={game.color} onPress={() => setShown('back')} /> : null}
          {data?.art ? <Chip label="Solo illustrazione" active={shown === 'art'} color={game.color} onPress={() => setShown('art')} /> : null}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loading: { marginBottom: 22 },
  block: { marginBottom: 22 },
  panel: { gap: 10, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  stat: { color: colors.textSecondary, fontSize: 13 },
  statValue: { color: colors.text, fontWeight: '800' },
  text: { color: colors.text, fontSize: 14, lineHeight: 21 },
  formats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border },
  format: { color: colors.textSecondary, fontSize: 12 },
  viewer: { flex: 1, backgroundColor: '#0B0C0FF5' },
  viewerTop: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  viewerName: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '800' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  viewerBody: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewerChoices: { minHeight: 68, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8 },
});
