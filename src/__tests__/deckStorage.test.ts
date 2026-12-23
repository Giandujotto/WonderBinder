import { describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { CardCatalogProvider, CatalogCard } from '../catalog/types';
import { addOrMergeCard, addWantedCard, getCard, initializeDatabase, listCards, removeCard, updateCard, type NewCard } from '../db/cards';
import { addCardsToGroup, createGroup, createSection, deleteGroup, listGroupContents, listGroups, listSections, setGroupFormat, setGroupQuantity } from '../db/groups';
import { listPriceHistory, listValueHistory, recordPrices } from '../db/history';
import { loadDeck } from '../decks/deckData';
import { importDeckList } from '../decks/import';
import { parseDeckList } from '../decks/list';
import { setOf, yugiohNumber } from '../catalog/setProgress';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-secure-store', () => ({}));

type NodeDatabase = { exec(sql: string): void; prepare(sql: string): Record<'run' | 'all' | 'get', (...params: string[]) => { lastInsertRowid?: number | bigint }> };
const { DatabaseSync } = jest.requireActual<{ DatabaseSync: new (path: string) => NodeDatabase }>('node:sqlite');
function memoryDatabase() {
  const db = new DatabaseSync(':memory:');
  const flat = (params: unknown[]) => (Array.isArray(params[0]) ? params[0] : params) as string[];
  return {
    execAsync: async (sql: string) => db.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => ({ lastInsertRowId: Number(db.prepare(sql).run(...flat(params)).lastInsertRowid) }),
    getAllAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).all(...flat(params)),
    getFirstAsync: async (sql: string, ...params: unknown[]) => db.prepare(sql).get(...flat(params)) ?? null,
  } as unknown as SQLiteDatabase;
}
const card = (name: string, quantity: number, extra: Partial<NewCard> = {}): NewCard => ({
  game: 'magic', name, nameEn: name, nameIt: null, externalId: `id-${name}`, source: 'scryfall', setName: 'Set A', collectorNumber: '1', rarity: null, colors: null, typeLine: null,
  language: 'en', quantity, condition: 'Near Mint', foil: false, purchasePrice: null, marketValue: null, imageUri: null, ...extra,
});
const open = async () => { const db = memoryDatabase(); await initializeDatabase(db); return db; };
const catalogCard = (name: string): CatalogCard => ({ game: 'onepiece', externalId: name, name, nameEn: name, collectorNumber: name });
const provider = { game: 'onepiece', source: 'optcg', label: '', searchHint: '', getPrintings: async () => [], search: async (query: string) => (query.startsWith('OP99') ? [] : [catalogCard(query)]) } as CardCatalogProvider;

describe('data saved by earlier versions', () => {
  it('keeps cards and collections when the new columns arrive', async () => {
    const db = memoryDatabase();
    await db.execAsync(`
      CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, name TEXT NOT NULL, set_name TEXT, collector_number TEXT, rarity TEXT, color_identity TEXT, type_line TEXT,
        quantity INTEGER NOT NULL DEFAULT 1, condition TEXT NOT NULL DEFAULT 'Near Mint', purchase_price REAL, market_value REAL, image_uri TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO cards (game, name, quantity) VALUES ('magic', 'Shock', 3);
      CREATE TABLE card_groups (id INTEGER PRIMARY KEY AUTOINCREMENT, game TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'group', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
      INSERT INTO card_groups (game, name) VALUES ('magic', 'Elfi');
      CREATE TABLE group_cards (group_id INTEGER NOT NULL, card_id INTEGER NOT NULL, quantity INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (group_id, card_id));
      INSERT INTO group_cards VALUES (1, 1, 2);`);
    await initializeDatabase(db);
    await initializeDatabase(db);
    expect(await listCards(db, 'magic')).toMatchObject([{ name: 'Shock', quantity: 3 }]);
    expect(await listGroups(db, 'magic')).toMatchObject([{ name: 'Elfi', format: null }]);
    expect((await listGroupContents(db, 'magic')).get(1)?.get(0)?.get(1)).toBe(2);
  });
});

describe('cards a deck wants', () => {
  it('stay out of the binder until they are found', async () => {
    const db = await open();
    const group = await createGroup(db, 'magic', 'Deck');
    const id = await addWantedCard(db, card('Bolt', 4));
    await setGroupQuantity(db, group, id, 4);
    expect(await listCards(db, 'magic')).toEqual([]);
    expect(await listCards(db, 'magic', true)).toHaveLength(1);
    expect((await loadDeck(db, 'magic', group))?.rows).toMatchObject([{ copies: 4, owned: 0 }]);
    // Scanned later: the same row, now owned, still in the deck.
    expect(await addOrMergeCard(db, card('Bolt', 3))).toBe(false);
    expect(await listCards(db, 'magic')).toMatchObject([{ id, quantity: 3 }]);
    expect((await loadDeck(db, 'magic', group))?.rows).toMatchObject([{ copies: 4, owned: 3 }]);
  });
  it('count as owned with another printing', async () => {
    const db = await open();
    const group = await createGroup(db, 'magic', 'Deck');
    await setGroupQuantity(db, group, await addWantedCard(db, card('Bolt', 0)), 2);
    await addOrMergeCard(db, card('Bolt', 2, { externalId: 'other', setName: 'Set B' }));
    expect((await loadDeck(db, 'magic', group))?.rows).toMatchObject([{ copies: 2, owned: 2 }]);
  });
  it('disappear at the next start when no collection wants them', async () => {
    const db = await open();
    const group = await createGroup(db, 'magic', 'Deck');
    await setGroupQuantity(db, group, await addWantedCard(db, card('Bolt', 0)), 1);
    await initializeDatabase(db);
    expect(await listCards(db, undefined, true)).toHaveLength(1);
    await deleteGroup(db, group);
    await initializeDatabase(db);
    expect(await listCards(db, undefined, true)).toEqual([]);
  });
  it('can be marked as found from their sheet', async () => {
    const db = await open();
    const id = await addWantedCard(db, card('Bolt', 0));
    await updateCard(db, { ...(await getCard(db, id))!, quantity: 2 });
    expect(await listCards(db)).toMatchObject([{ id, quantity: 2 }]);
  });
});

describe('copies shared between decks', () => {
  it('warns only when they are not enough, and ignores plain collections and maybe lists', async () => {
    const db = await open();
    await addOrMergeCard(db, card('Sol Ring', 1));
    const [{ id }] = await listCards(db);
    const [a, b, c] = [await createGroup(db, 'magic', 'A'), await createGroup(db, 'magic', 'B'), await createGroup(db, 'magic', 'Scambi')];
    for (const group of [a, b, c]) await addCardsToGroup(db, group, [{ id, quantity: 1 }]);
    expect((await loadDeck(db, 'magic', a))?.shared).toEqual([]);
    await setGroupFormat(db, b, 'commander');
    expect((await loadDeck(db, 'magic', a))?.shared).toMatchObject([{ name: 'Sol Ring', owned: 1, uses: [{ name: 'B', copies: 1 }] }]);
    await setGroupQuantity(db, b, id, 0);
    await setGroupQuantity(db, b, id, 1, await createSection(db, b, 'Maybe list'));
    expect((await loadDeck(db, 'magic', a))?.shared).toEqual([]);
  });
});

describe('importing a list', () => {
  it('uses owned cards first, adds the others as wanted, and says what it did not find', async () => {
    const db = await open();
    await addOrMergeCard(db, card('Nami', 2, { game: 'onepiece', collectorNumber: 'OP01-016', externalId: 'a' }));
    await addOrMergeCard(db, card('Nami', 1, { game: 'onepiece', collectorNumber: 'OP01-016', externalId: 'b', setName: 'Promo' }));
    const group = await createGroup(db, 'onepiece', 'Deck');
    const lines = parseDeckList('onepiece', '4xOP01-016\n2xOP01-024\n1xOP99-999\nSideboard\n1xOP01-024').lines;
    for (let round = 0; round < 2; round += 1) {
      const result = await importDeckList(db, 'onepiece', group, lines, provider);
      expect(result).toEqual({ copies: 7, notFound: ['1xOP99-999'], offline: false });
      const rows = (await loadDeck(db, 'onepiece', group))!.rows;
      expect(rows.map((row) => [row.card.collectorNumber, row.role, row.copies, row.owned]).sort()).toEqual([
        ['OP01-016', 'main', 1, 1], ['OP01-016', 'main', 3, 2], ['OP01-024', 'main', 2, 0], ['OP01-024', 'side', 1, 0],
      ]);
      expect(await listCards(db, 'onepiece')).toHaveLength(2);
      expect(await listSections(db, 'onepiece')).toHaveLength(1);
    }
  });
});

describe('price history', () => {
  it('writes only changes and survives a source that does not answer', async () => {
    const db = await open();
    await addOrMergeCard(db, card('Bolt', 2));
    const cards = await listCards(db);
    const { id } = cards[0];
    await recordPrices(db, cards, { [id]: { price: 1 } }, new Date(2026, 0, 1));
    await recordPrices(db, cards, { [id]: { price: 1 } }, new Date(2026, 0, 2));
    await recordPrices(db, cards, {}, new Date(2026, 0, 3));
    await recordPrices(db, cards, { [id]: { price: 3 } }, new Date(2026, 0, 4));
    await recordPrices(db, cards, { [id]: { price: 4 } }, new Date(2026, 0, 4));
    expect((await listPriceHistory(db)).map((point) => [point.day, point.price])).toEqual([['2026-01-01', 1], ['2026-01-04', 4]]);
    expect((await listValueHistory(db)).map((point) => point.value)).toEqual([2, 2, 2, 8]);
    await updateCard(db, { ...cards[0], foil: true });
    expect(await listPriceHistory(db)).toEqual([]);
    await recordPrices(db, cards, { [id]: { price: 9 } }, new Date(2026, 0, 5));
    await removeCard(db, id);
    expect(await listPriceHistory(db)).toEqual([]);
  });
  it('writes nothing without any price', async () => {
    const db = await open();
    await addOrMergeCard(db, card('Bolt', 2));
    await recordPrices(db, await listCards(db), {});
    expect(await listValueHistory(db)).toEqual([]);
  });
});

describe('set numbers', () => {
  it('reads them whatever the language', () => {
    expect(['RA01-IT043', 'RA01-EN043', 'LOB-I000', 'MRD-060', 'LDK2-ITK01'].map(yugiohNumber)).toEqual([
      { set: 'RA01', number: '43' }, { set: 'RA01', number: '43' }, { set: 'LOB', number: '0' }, { set: 'MRD', number: '60' }, { set: 'LDK2', number: 'K1' },
    ]);
    expect(yugiohNumber('boh')).toBeNull();
    expect(setOf({ game: 'onepiece', externalId: 'x', setName: null, collectorNumber: 'OP01-024' })).toEqual({ key: 'OP01', number: '24' });
    expect(setOf({ game: 'pokemon', externalId: 'sv03.5-006', setName: null, collectorNumber: null })).toEqual({ key: 'sv03.5', number: '6' });
  });
});
