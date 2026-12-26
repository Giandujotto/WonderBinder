import type { SQLiteDatabase } from 'expo-sqlite';
import type { PriceSource } from '../catalog/collectionPrices';
import type { GameId } from './cards';

/**
 * Prices over time, so the value of the collection can be followed. A price is written only when it
 * changes, and the value of each day is kept apart: it also counts cards added and removed. Each one
 * remembers its source: prices of two sources are never compared, or changing source would look like a jump.
 */
export async function initializeHistoryTables(db: SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS price_history (
      card_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      price REAL NOT NULL,
      source TEXT NOT NULL DEFAULT 'cardmarket',
      PRIMARY KEY (card_id, day)
    );
    CREATE TABLE IF NOT EXISTS value_history (
      day TEXT NOT NULL,
      game TEXT NOT NULL,
      value REAL NOT NULL,
      copies INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'cardmarket',
      PRIMARY KEY (day, game)
    );
  `);
  // Before the sources were kept, every price came from Cardmarket.
  for (const table of ['price_history', 'value_history']) {
    const columns = await db.getAllAsync<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!columns.some((column) => column.name === 'source')) await db.execAsync(`ALTER TABLE ${table} ADD COLUMN source TEXT NOT NULL DEFAULT 'cardmarket'`);
  }
}

export type PricePoint = { cardId: number; day: string; price: number };
export type ValuePoint = { day: string; game: GameId; value: number; copies: number };

/** The phone's own date, "2026-12-22". */
export function dayOf(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export async function forgetHistory(db: SQLiteDatabase, cardId: number): Promise<void> {
  await db.runAsync('DELETE FROM price_history WHERE card_id = ?', cardId);
  await db.runAsync('DELETE FROM price_alerts WHERE card_id = ?', cardId);
}

type LastPrice = { price: number; source: string };

/** The latest price known of every card. */
async function latest(db: SQLiteDatabase): Promise<Map<number, LastPrice>> {
  const rows = await db.getAllAsync<{ card_id: number } & LastPrice>(
    'SELECT h.card_id, h.price, h.source FROM price_history h JOIN (SELECT card_id, MAX(day) AS day FROM price_history GROUP BY card_id) l ON l.card_id = h.card_id AND l.day = h.day',
  );
  return new Map(rows.map((row) => [row.card_id, row]));
}

/** The last price of each card from a source, to show at once while the prices are read. */
export async function lastPrices(db: SQLiteDatabase, source: PriceSource): Promise<Record<number, { price: number }>> {
  return Object.fromEntries([...await latest(db)].flatMap(([id, last]) => (last.source === source ? [[id, { price: last.price }]] : [])));
}

/**
 * Writes today's prices and the value of each game. A card whose price could not be read keeps its
 * last one, so a source out of reach does not look like a fall. Nothing is written for a game with
 * no price at all; the ones in `emptied`, which have no cards left, go to zero.
 */
export async function recordPrices(
  db: SQLiteDatabase,
  cards: { id: number; game: GameId; quantity: number }[],
  prices: Record<number, { price: number | null } | null | undefined>,
  now = new Date(),
  emptied: GameId[] = [],
  source: PriceSource = 'cardmarket',
): Promise<void> {
  const day = dayOf(now);
  const last = await latest(db);
  const totals = new Map<GameId, { value: number; copies: number; priced: boolean }>();
  for (const card of cards) {
    if (card.quantity <= 0) continue;
    const fresh = prices[card.id]?.price ?? null;
    const before = last.get(card.id);
    const known = before?.source === source ? before.price : null;
    if (fresh !== null && fresh !== known) {
      await db.runAsync('INSERT INTO price_history (card_id, day, price, source) VALUES (?, ?, ?, ?) ON CONFLICT(card_id, day) DO UPDATE SET price = excluded.price, source = excluded.source', card.id, day, fresh, source);
      // What the user knew was the price of the other source.
      if (before && before.source !== source) await db.runAsync('DELETE FROM price_alerts WHERE card_id = ?', card.id);
    }
    const price = fresh ?? known;
    const total = totals.get(card.game) ?? { value: 0, copies: 0, priced: false };
    total.copies += card.quantity;
    if (price !== null) { total.value += price * card.quantity; total.priced = true; }
    totals.set(card.game, total);
  }
  for (const [game, total] of totals) {
    if (!total.priced) continue;
    await db.runAsync(
      'INSERT INTO value_history (day, game, value, copies, source) VALUES (?, ?, ?, ?, ?) ON CONFLICT(day, game) DO UPDATE SET value = excluded.value, copies = excluded.copies, source = excluded.source',
      day, game, Math.round(total.value * 100) / 100, total.copies, source,
    );
  }
  for (const game of emptied) {
    const previous = await db.getFirstAsync<{ value: number; source: string }>('SELECT value, source FROM value_history WHERE game = ? ORDER BY day DESC LIMIT 1', game);
    if (previous?.value) await db.runAsync('INSERT INTO value_history (day, game, value, copies, source) VALUES (?, ?, 0, 0, ?) ON CONFLICT(day, game) DO UPDATE SET value = 0, copies = 0', day, game, previous.source);
  }
}

/** The value of each day, for each game only from the source used last. */
export async function listValueHistory(db: SQLiteDatabase): Promise<ValuePoint[]> {
  return db.getAllAsync<ValuePoint>('SELECT day, game, value, copies FROM value_history v WHERE source = (SELECT source FROM value_history l WHERE l.game = v.game ORDER BY day DESC LIMIT 1) ORDER BY day');
}

/** The prices of each card, only from the source used last. */
export async function listPriceHistory(db: SQLiteDatabase): Promise<PricePoint[]> {
  const rows = await db.getAllAsync<{ card_id: number; day: string; price: number; source: string }>('SELECT card_id, day, price, source FROM price_history ORDER BY day');
  const sources = new Map(rows.map((row) => [row.card_id, row.source]));
  return rows.filter((row) => row.source === sources.get(row.card_id)).map((row) => ({ cardId: row.card_id, day: row.day, price: row.price }));
}

/** Total value for each day, the last value of a game standing for the days it was not read. */
export function valueByDay(points: ValuePoint[], games: ReadonlySet<GameId>, since: string): { day: string; value: number }[] {
  const latest = new Map<GameId, number>();
  const days = new Map<string, number>();
  for (const point of points) {
    if (!games.has(point.game)) continue;
    latest.set(point.game, point.value);
    days.set(point.day, [...latest.values()].reduce((sum, value) => sum + value, 0));
  }
  return [...days].filter(([day]) => day >= since).map(([day, value]) => ({ day, value: Math.round(value * 100) / 100 }));
}

export type PriceChange = { cardId: number; from: number; to: number; difference: number };

/** How each card's price moved since a day: from the price it had then (or its first one after) to now. */
export function priceChanges(points: PricePoint[], since: string): PriceChange[] {
  const byCard = new Map<number, PricePoint[]>();
  for (const point of points) byCard.set(point.cardId, [...(byCard.get(point.cardId) ?? []), point]);
  return [...byCard].flatMap(([cardId, list]) => {
    const start = [...list].reverse().find((point) => point.day <= since) ?? list[0];
    const end = list[list.length - 1];
    const difference = Math.round((end.price - start.price) * 100) / 100;
    return difference ? [{ cardId, from: start.price, to: end.price, difference }] : [];
  });
}
