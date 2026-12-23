import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, type } from '../theme';

/** Vertical bars with the count above each, e.g. a mana curve. */
export function BarChart({ bars, color, height = 90 }: { bars: { label: string; count: number }[]; color: string; height?: number }) {
  const highest = Math.max(1, ...bars.map((bar) => bar.count));
  return (
    <View style={styles.bars} accessible accessibilityLabel={bars.map((bar) => `${bar.label}: ${bar.count}`).join(', ')}>
      {bars.map((bar) => (
        <View key={bar.label} style={styles.barColumn}>
          <Text style={styles.barCount}>{bar.count || ' '}</Text>
          <View style={{ height, justifyContent: 'flex-end', alignSelf: 'stretch' }}>
            <View style={{ height: bar.count ? Math.max(3, (bar.count / highest) * height) : 1, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: bar.count ? color : colors.border }} />
          </View>
          <Text style={styles.barLabel} numberOfLines={1}>{bar.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** Horizontal bars for a few named parts. */
export function ShareBars({ bars, color }: { bars: { label: string; count: number }[]; color: string }) {
  const highest = Math.max(1, ...bars.map((bar) => bar.count));
  return (
    <View style={styles.shares}>
      {bars.map((bar) => (
        <View key={bar.label} style={styles.shareRow}>
          <Text style={styles.shareLabel} numberOfLines={1}>{bar.label}</Text>
          <View style={styles.shareTrack}><View style={{ width: `${(bar.count / highest) * 100}%`, height: 8, borderRadius: 4, backgroundColor: color }} /></View>
          <Text style={styles.shareCount}>{bar.count}</Text>
        </View>
      ))}
    </View>
  );
}

const euro = (value: number) => `€ ${value.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const dayLabel = (day: string) => `${Number(day.slice(8))}/${Number(day.slice(5, 7))}`;

/** A line over time; dragging a finger on it shows the value of that day. */
export function LineChart({ points, color, height = 150 }: { points: { day: string; value: number }[]; color: string; height?: number }) {
  const [width, setWidth] = useState(0);
  const [touched, setTouched] = useState<number | null>(null);
  if (points.length < 2) return null;
  const values = points.map((point) => point.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const pad = (high - low || high || 1) * 0.12;
  const first = Date.parse(points[0].day);
  const span = Date.parse(points[points.length - 1].day) - first || 1;
  const place = points.map((point) => ({
    x: 6 + ((Date.parse(point.day) - first) / span) * Math.max(0, width - 12),
    y: 6 + (1 - (point.value - low + pad) / (high - low + pad * 2)) * (height - 12),
  }));
  const nearest = (x: number) => place.reduce((best, spot, index) => (Math.abs(spot.x - x) < Math.abs(place[best].x - x) ? index : best), 0);
  const shown = touched !== null && touched < points.length ? touched : points.length - 1;
  return (
    <View>
      <Text style={styles.lineValue}>{euro(points[shown].value)} <Text style={type.caption}>{dayLabel(points[shown].day)}</Text></Text>
      <View
        style={{ height }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(event) => setTouched(nearest(event.nativeEvent.locationX))}
        onResponderMove={(event) => setTouched(nearest(event.nativeEvent.locationX))}
        onResponderTerminationRequest={() => true}
        accessible
        accessibilityLabel={`Da ${euro(points[0].value)} a ${euro(points[points.length - 1].value)}`}
      >
        <View style={[StyleSheet.absoluteFill, styles.plot]} pointerEvents="none">
          {width > 0 && place.slice(1).map((spot, index) => {
            const from = place[index];
            const length = Math.hypot(spot.x - from.x, spot.y - from.y);
            return (
              <View
                key={points[index + 1].day}
                style={{ position: 'absolute', left: (from.x + spot.x) / 2 - length / 2, top: (from.y + spot.y) / 2 - 1, width: length, height: 2, borderRadius: 1, backgroundColor: color, transform: [{ rotate: `${Math.atan2(spot.y - from.y, spot.x - from.x)}rad` }] }}
              />
            );
          })}
          {width > 0 && <View style={{ position: 'absolute', left: place[shown].x - 5, top: place[shown].y - 5, width: 10, height: 10, borderRadius: 5, backgroundColor: color, borderWidth: 2, borderColor: colors.surface }} />}
        </View>
      </View>
      <View style={styles.lineEnds}>
        <Text style={type.caption}>{dayLabel(points[0].day)}</Text>
        <Text style={type.caption}>{dayLabel(points[points.length - 1].day)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bars: { flexDirection: 'row', gap: 6 },
  barColumn: { flex: 1, maxWidth: 48, alignItems: 'center' },
  barCount: { color: colors.text, fontSize: 12, fontWeight: '800', marginBottom: 3 },
  barLabel: { color: colors.textSecondary, fontSize: 12, marginTop: 4 },
  shares: { gap: 8 },
  shareRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  shareLabel: { width: 104, color: colors.textSecondary, fontSize: 13 },
  shareTrack: { flex: 1 },
  shareCount: { minWidth: 26, textAlign: 'right', color: colors.text, fontSize: 13, fontWeight: '800' },
  plot: { borderBottomWidth: 1, borderBottomColor: colors.border },
  lineValue: { color: colors.text, fontSize: 20, fontWeight: '900', marginBottom: 6 },
  lineEnds: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
});
