import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from './cards';
import { dayOf, listPriceHistory, type PricePoint } from './history';

/** Alerts look at this many days. */
export const ALERT_DAYS = 30;
/** Below this difference in euros a move is not worth an alert: commons double all the time. */
export const ALERT_MIN_EUROS = 2;
/** The prices are kept by the catalog cache for up to this many hours. */
const CACHE_HOURS = 12;

/** `price` is null when nothing is waiting to be seen; `seen_*` is what the user already knows. */
export async function initializeAlertTables(db: SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS price_alerts (
      card_id INTEGER PRIMARY KEY NOT NULL,
      base REAL,
      price REAL,
      seen_price REAL,
      seen_day TEXT
    );
  `);
}

export type PriceAlert = { cardId: number; from: number; to: number };
type Seen = { price: number; day: string };

const daysBefore = (now: Date, days: number) => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));

/** 1 for a strong rise, -1 for a strong fall, 0 otherwise. +50% up matches a third lost going down. */
function move(from: number, to: number, percent: number): number {
  const [low, high] = from < to ? [from, to] : [to, from];
  const strong = high - low >= ALERT_MIN_EUROS - 1e-9 && high >= low * (1 + percent / 100) - 1e-9;
  return strong ? Math.sign(to - from) : 0;
}

/**
 * The strong move of one card, or null. `points` are its prices, oldest first, the last one being
 * the price read now. A new price counts only when a reading of another day says the same.
 */
export function findAlert(points: PricePoint[], percent: number, now: Date, seen?: Seen | null): Omit<PriceAlert, 'cardId'> | null {
  const last = points[points.length - 1];
  if (!last) return null;
  const since = daysBefore(now, ALERT_DAYS);
  const from = seen && seen.day >= since ? seen.price : ([...points].reverse().find((point) => point.day <= since) ?? points[0]).price;
  const direction = move(from, last.price, percent);
  if (!direction) return null;
  // Written today, or yesterday and possibly still read from the cache: the price before must agree.
  const single = last.day === dayOf(now) || (last.day === daysBefore(now, 1) && now.getHours() < CACHE_HOURS);
  const before = points[points.length - 2];
  if (single && (!before || move(from, before.price, percent) !== direction)) return null;
  return { from, to: last.price };
}

/** Looks for strong moves after the prices have been recorded. Cards not read now keep what they had. */
export async function updatePriceAlerts(
  db: SQLiteDatabase,
  cards: { id: number; game: GameId }[],
  prices: Record<number, { price: number | null } | null | undefined>,
  percent: number,
  now = new Date(),
): Promise<void> {
  const history = new Map<number, PricePoint[]>();
  for (const point of await listPriceHistory(db)) {
    const list = history.get(point.cardId);
    if (list) list.push(point);
    else history.set(point.cardId, [point]);
  }
  const rows = await db.getAllAsync<{ card_id: number; base: number | null; price: number | null; seen_price: number | null; seen_day: string | null }>('SELECT * FROM price_alerts');
  const known = new Map(rows.map((row) => [row.card_id, row]));
  for (const card of cards) {
    if ((prices[card.id]?.price ?? null) === null) continue;
    const row = known.get(card.id);
    const seen = row && row.seen_price !== null && row.seen_day !== null ? { price: row.seen_price, day: row.seen_day } : null;
    const alert = findAlert(history.get(card.id) ?? [], percent, now, seen);
    if ((alert?.from ?? null) === (row?.base ?? null) && (alert?.to ?? null) === (row?.price ?? null)) continue;
    await db.runAsync(
      'INSERT INTO price_alerts (card_id, base, price) VALUES (?, ?, ?) ON CONFLICT(card_id) DO UPDATE SET base = excluded.base, price = excluded.price',
      card.id, alert?.from ?? null, alert?.to ?? null,
    );
  }
}

/** The alerts still to be seen, the strongest first. */
export async function listPriceAlerts(db: SQLiteDatabase): Promise<PriceAlert[]> {
  const rows = await db.getAllAsync<{ card_id: number; base: number; price: number }>('SELECT card_id, base, price FROM price_alerts WHERE base IS NOT NULL AND price IS NOT NULL');
  const strength = (alert: PriceAlert) => Math.max(alert.from, alert.to) / Math.min(alert.from, alert.to);
  return rows.map((row) => ({ cardId: row.card_id, from: row.base, to: row.price })).sort((a, b) => strength(b) - strength(a));
}

/** The user has seen these: the same card comes back only after another strong move from here. */
export async function markAlertsSeen(db: SQLiteDatabase, alerts: PriceAlert[], now = new Date()): Promise<void> {
  for (const alert of alerts) {
    await db.runAsync('UPDATE price_alerts SET seen_price = ?, seen_day = ?, base = NULL, price = NULL WHERE card_id = ?', alert.to, dayOf(now), alert.cardId);
  }
}
