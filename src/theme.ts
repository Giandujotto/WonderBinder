import { StyleSheet } from 'react-native';

/** Shared palette and type scale: deep ink background, warm paper text, one accent per game. */
export const colors = {
  background: '#14151A',
  surface: '#1D1F26',
  surfaceRaised: '#252832',
  border: '#2E313C',
  borderStrong: '#3B3F4C',
  text: '#F1EEE7',
  textSecondary: '#B6B3AC',
  muted: '#7F7D7A',
  accent: '#C7B2F0',
  accentInk: '#1A1526',
  danger: '#F09A8C',
  success: '#8FD3C1',
};

export const radius = { sm: 10, md: 14, lg: 20, xl: 26 };

export const type = StyleSheet.create({
  eyebrow: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  title: { color: colors.text, fontSize: 28, fontWeight: '900', letterSpacing: -0.5 },
  heading: { color: colors.text, fontSize: 20, fontWeight: '800', letterSpacing: -0.2 },
  body: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  label: { color: colors.textSecondary, fontSize: 12, fontWeight: '700' },
  caption: { color: colors.muted, fontSize: 12, lineHeight: 17 },
});

/** Card proportions shared by every TCG supported (63 × 88 mm). */
export const CARD_RATIO = 63 / 88;
