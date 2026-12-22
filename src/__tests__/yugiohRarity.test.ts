import { describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { storedExternalId } from '../catalog';
import { bestPrinting, catalogFields, storedCatalogCard } from '../catalog/save';
import type { CardCatalogProvider, CatalogPrinting } from '../catalog/types';
import { createYugiohProvider, yugiohPrintingId } from '../catalog/yugioh';
import { addOrMergeCard, initializeDatabase, listCards, updateCard, type NewCard } from '../db/cards';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-secure-store', () => ({}));

/** Node's own SQLite (its types are not installed in the project). */
type NodeDatabase = {
  exec(sql: string): void;
  prepare(sql: string): Record<'run' | 'all' | 'get', (...params: string[]) => unknown>;
};
const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => NodeDatabase }>('node:sqlite');

/** The app's database calls on an in-memory SQLite. */
function memoryDatabase() {
  const db = new DatabaseSync(':memory:');
  const flat = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as string[];
  return {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).run(...flat(params)),
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...flat(params)),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...flat(params)) ?? null,
  } as unknown as SQLiteDatabase;
}

const DRAGOSTAPELIA = '69946549';
const RARITIES = ['Quarter Century Secret Rare', "Collector's Rare", 'Ultimate Rare', 'Platinum Secret Rare', 'Secret Rare', 'Ultra Rare', 'Super Rare'];

async function setup() {
  const db = memoryDatabase();
  await initializeDatabase(db);
  for (const language of ['en', 'it']) {
    for (const rarity of RARITIES) {
      for (const art of rarity === 'Ultra Rare' ? [1, 2] : [1]) {
        await db.runAsync(
          'INSERT INTO ygo_prints (card_id, set_number, set_name, rarity, language, released, art) VALUES (?, ?, ?, ?, ?, ?, ?)',
          DRAGOSTAPELIA, `RA01-${language.toUpperCase()}027`, 'Rarity Collection', rarity, language, '2023-11-02', art,
        );
      }
    }
  }
  const provider = createYugiohProvider(db);
  const printings = await provider.getPrintings({ game: 'yugioh', externalId: DRAGOSTAPELIA, name: 'Predapianta Dragostapelia' });
  return { db, provider, printings };
}

const find = (printings: CatalogPrinting[], rarity: string, language = 'it', art = 1) =>
  printings.find((p) => p.externalId === yugiohPrintingId(DRAGOSTAPELIA, `RA01-${language.toUpperCase()}027`, rarity, art))!;

const copy = (provider: CardCatalogProvider, printing: CatalogPrinting): NewCard => ({
  ...catalogFields('yugioh', provider, printing),
  quantity: 1, condition: 'Near Mint', foil: false, purchasePrice: null, marketValue: null, imageUri: null,
});

describe('Yu-Gi-Oh! rarities of one set number', () => {
  it('reopens a saved card on its own rarity, language and artwork', async () => {
    const { db, provider, printings } = await setup();
    expect(printings).toHaveLength(16);
    for (const printing of printings) {
      await db.runAsync('DELETE FROM cards');
      await addOrMergeCard(db, copy(provider, printing));
      const [saved] = await listCards(db);
      expect(bestPrinting('yugioh', printings, storedCatalogCard(saved)!)?.externalId).toBe(printing.externalId);
    }
  });

  it('keeps two rarities as two cards, and adds up copies of the same one', async () => {
    const { db, provider, printings } = await setup();
    expect(await addOrMergeCard(db, copy(provider, find(printings, RARITIES[0])))).toBe(false);
    expect(await addOrMergeCard(db, copy(provider, find(printings, 'Secret Rare')))).toBe(false);
    expect(await addOrMergeCard(db, copy(provider, find(printings, 'Ultra Rare')))).toBe(false);
    expect(await addOrMergeCard(db, copy(provider, find(printings, 'Ultra Rare', 'it', 2)))).toBe(false);
    expect(await addOrMergeCard(db, copy(provider, find(printings, 'Secret Rare')))).toBe(true);
    expect((await listCards(db)).map((card) => [card.rarity, card.quantity]).sort()).toEqual([
      [RARITIES[0], 1], ['Secret Rare', 2], ['Ultra Rare', 1], ['Ultra Rare', 1],
    ]);
  });

  it('changes the rarity of a card while another rarity is in the binder', async () => {
    const { db, provider, printings } = await setup();
    await addOrMergeCard(db, copy(provider, find(printings, RARITIES[0])));
    await addOrMergeCard(db, { ...copy(provider, find(printings, 'Super Rare')), rarity: 'Super Rare' });
    const card = (await listCards(db)).find((item) => item.rarity === 'Super Rare');
    expect(card).toBeDefined();
    await updateCard(db, { ...card!, ...catalogFields('yugioh', provider, find(printings, 'Secret Rare')) });
    expect((await listCards(db)).map((item) => item.rarity).sort()).toEqual([RARITIES[0], 'Secret Rare']);
  });

  it('still recognises cards saved before artworks were kept', () => {
    expect(storedExternalId('yugioh', yugiohPrintingId(DRAGOSTAPELIA, 'RA01-IT027', 'Secret Rare'))).toBe(DRAGOSTAPELIA);
  });
});
