import { describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { createBackup, readBackup, restoreBackup } from '../backup/data';
import { findAlert, listPriceAlerts, markAlertsSeen, updatePriceAlerts } from '../db/alerts';
import { addCard, initializeDatabase, listCards, removeCard, type NewCard } from '../db/cards';
import { lastPrices, listPriceHistory, listValueHistory, recordPrices } from '../db/history';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-secure-store', () => ({}));

type NodeDatabase = { exec(sql: string): void; prepare(sql: string): Record<'run' | 'all' | 'get', (...params: string[]) => { lastInsertRowid?: number | bigint }> };
const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => NodeDatabase }>('node:sqlite');
async function open() {
  const node = new DatabaseSync(':memory:');
  const flat = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as string[];
  const db = {
    execAsync: async (sql: string) => node.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ lastInsertRowId: Number(node.prepare(sql).run(...flat(params)).lastInsertRowid) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => node.prepare(sql).all(...flat(params)),
    getFirstAsync: async (sql: string, ...params: unknown[]) => node.prepare(sql).get(...flat(params)) ?? null,
    withTransactionAsync: async (work: () => Promise<void>) => work(),
  } as unknown as SQLiteDatabase;
  await initializeDatabase(db);
  return db;
}
const card: NewCard = {
  game: 'magic', name: 'A', nameEn: 'A', nameIt: null, externalId: 'a', source: 'scryfall', setName: 'S', collectorNumber: '1', rarity: null, colors: [], typeLine: null,
  language: 'it', quantity: 1, condition: 'Near Mint', foil: false, purchasePrice: null, imageUri: null,
};
/** A day of January 2027, in the evening unless told otherwise. */
const on = (day: number, hour = 20) => new Date(2027, 0, day, hour);
const points = (...list: [number, number][]) => list.map(([day, price]) => ({ cardId: 1, day: `2027-01-${String(day).padStart(2, '0')}`, price }));

describe('strong price moves', () => {
  it('needs both the percentage and two euros', () => {
    expect(findAlert(points([1, 10], [5, 15]), 50, on(8))).toEqual({ from: 10, to: 15 });
    expect(findAlert(points([1, 10], [5, 14.9]), 50, on(8))).toBeNull();
    expect(findAlert(points([1, 0.05], [5, 1.5]), 50, on(8))).toBeNull();
    expect(findAlert(points([1, 1], [5, 3]), 50, on(8))).toEqual({ from: 1, to: 3 });
    expect(findAlert(points([1, 10], [5, 15]), 100, on(8))).toBeNull();
    expect(findAlert(points([1, 10], [5, 13]), 30, on(8))).toEqual({ from: 10, to: 13 });
  });

  it('finds falls of a third', () => {
    expect(findAlert(points([1, 15], [5, 10]), 50, on(8))).toEqual({ from: 15, to: 10 });
    expect(findAlert(points([1, 15], [5, 10.5]), 50, on(8))).toBeNull();
  });

  it('waits for a reading of a second day', () => {
    expect(findAlert(points([1, 10], [5, 20]), 50, on(5))).toBeNull();
    // The next day the price may still be the saved one.
    expect(findAlert(points([1, 10], [5, 20]), 50, on(6))).toBeNull();
    expect(findAlert(points([1, 10], [5, 20]), 50, on(7, 8))).toEqual({ from: 10, to: 20 });
    expect(findAlert(points([1, 10], [5, 20], [6, 21]), 50, on(6, 8))).toEqual({ from: 10, to: 21 });
    expect(findAlert(points([1, 10], [5, 20], [6, 10.5]), 50, on(6))).toBeNull();
    expect(findAlert(points([5, 20]), 50, on(5))).toBeNull();
    expect(findAlert([], 50, on(5))).toBeNull();
  });

  it('looks at the last 30 days only', () => {
    const old = [{ cardId: 1, day: '2026-11-01', price: 5 }, { cardId: 1, day: '2026-12-01', price: 10 }];
    expect(findAlert(old, 50, on(8))).toBeNull();
    expect(findAlert([...old, ...points([5, 16])], 50, on(8))).toEqual({ from: 10, to: 16 });
  });
});

describe('alerts kept in the database', () => {
  async function setup() {
    const db = await open();
    const id = await addCard(db, card);
    const read = async (price: number | null, now: Date) => {
      const cards = await listCards(db);
      const prices = { [id]: { price } };
      await recordPrices(db, cards, prices, now);
      await updatePriceAlerts(db, cards, prices, 50, now);
      return listPriceAlerts(db);
    };
    return { db, id, read };
  }

  it('does not repeat an alert already seen, until the price moves again', async () => {
    const { db, id, read } = await setup();
    expect(await read(10, on(1))).toEqual([]);
    expect(await read(20, on(2))).toEqual([]);
    expect(await read(20, on(3))).toEqual([]);
    const found = await read(20, on(4));
    expect(found).toEqual([{ cardId: id, from: 10, to: 20 }]);
    // Source out of reach: the alert stays.
    expect(await read(null, on(5))).toEqual(found);
    await markAlertsSeen(db, found, on(5));
    expect(await listPriceAlerts(db)).toEqual([]);
    expect(await read(20, on(6))).toEqual([]);
    expect(await read(22, on(7))).toEqual([]);
    await read(12, on(8));
    expect(await read(12, on(10))).toEqual([{ cardId: id, from: 20, to: 12 }]);
    // Still there at the next reading, measured from what the user knew.
    expect(await read(12.5, on(11))).toEqual([{ cardId: id, from: 20, to: 12.5 }]);
  });

  it('drops an alert when the price goes back before being seen', async () => {
    const { read } = await setup();
    await read(10, on(1));
    await read(20, on(2));
    expect(await read(20, on(4))).toHaveLength(1);
    expect(await read(10, on(5))).toEqual([]);
  });

  it('forgets the alerts of removed cards and of a restored collection', async () => {
    const { db, id, read } = await setup();
    await read(10, on(1));
    await read(20, on(2));
    expect(await read(20, on(4))).toHaveLength(1);
    const backup = readBackup(await createBackup(db, { priceAlert: '100' }));
    expect(backup.settings.priceAlert).toBe('100');
    await restoreBackup(db, backup, (uri) => uri);
    expect(await listPriceAlerts(db)).toEqual([]);
    expect(await read(20, on(5))).toHaveLength(1);
    await removeCard(db, id);
    expect(await listPriceAlerts(db)).toEqual([]);
  });
});

describe('prices of two sources', () => {
  it('are never compared, and the old ones come back with their source', async () => {
    const db = await open();
    const id = await addCard(db, card);
    const read = async (price: number | null, now: Date, source: 'cardmarket' | 'cardtrader') => {
      const cards = await listCards(db);
      await recordPrices(db, cards, { [id]: { price } }, now, [], source);
      await updatePriceAlerts(db, cards, { [id]: { price } }, 50, now);
    };
    await read(10, on(1), 'cardmarket');
    await read(30, on(3), 'cardtrader');
    await read(30, on(6), 'cardtrader');
    expect(await listPriceAlerts(db)).toEqual([]);
    expect((await listPriceHistory(db)).map((point) => point.price)).toEqual([30]);
    expect((await listValueHistory(db)).map((point) => point.value)).toEqual([30, 30]);
    expect(await lastPrices(db, 'cardtrader')).toEqual({ [id]: { price: 30 } });
    expect(await lastPrices(db, 'cardmarket')).toEqual({});
    // The source survives a backup; a file from before says nothing and means Cardmarket.
    const file = await createBackup(db, {});
    await restoreBackup(db, readBackup(file), (uri) => uri);
    expect((await listValueHistory(db)).map((point) => point.value)).toEqual([30, 30]);
    expect(readBackup(file.replace(/,"source":"(cardmarket|cardtrader)"/g, '')).prices[0].source).toBe('cardmarket');
    // Without the token again: the same price as before is written, being the current source's.
    await read(10, on(8), 'cardmarket');
    expect((await listPriceHistory(db)).map((point) => point.price)).toEqual([10, 10]);
  });

  it('adds the source to a database of an older version', async () => {
    const db = await open();
    await db.execAsync("DROP TABLE price_history; CREATE TABLE price_history (card_id INTEGER NOT NULL, day TEXT NOT NULL, price REAL NOT NULL, PRIMARY KEY (card_id, day)); INSERT INTO price_history VALUES (1, '2027-01-01', 4)");
    await initializeDatabase(db);
    expect(await lastPrices(db, 'cardmarket')).toEqual({ 1: { price: 4 } });
  });
});

describe('One Piece copies saved by older versions', () => {
  it('lose the foil mark, joining an identical copy, and start their prices again once', async () => {
    const db = await open();
    const nami: NewCard = { ...card, game: 'onepiece', name: 'Nami', externalId: 'n', source: 'optcg' };
    await addCard(db, { ...nami, quantity: 2 });
    await addCard(db, { ...nami, foil: true });
    const other = await addCard(db, card);
    const day = on(5);
    const save = async () => recordPrices(db, await listCards(db), Object.fromEntries((await listCards(db)).map((item) => [item.id, { price: 3 }])), day);
    await save();
    await db.execAsync('PRAGMA user_version = 0');
    await initializeDatabase(db);
    const cards = await listCards(db, 'onepiece');
    expect(cards.map((item) => [item.quantity, item.foil])).toEqual([[3, false]]);
    expect(await db.getAllAsync('SELECT card_id FROM price_history')).toEqual([expect.objectContaining({ card_id: other })]);
    await save();
    await initializeDatabase(db);
    expect(await db.getAllAsync('SELECT card_id FROM price_history')).toHaveLength(2);
  });
});
