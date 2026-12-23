import { describe, expect, it, jest } from '@jest/globals';
import type { SQLiteDatabase } from 'expo-sqlite';
import { cardsCsv } from '../backup/csv';
import { cardsWithoutImage, downloadMissingImages, restoredImage } from '../backup/images';
import { backupSummary, createBackup, readBackup, restoreBackup } from '../backup/data';
import { addCard, addWantedCard, initializeDatabase, listCards, type NewCard } from '../db/cards';
import { createGroup, createSection, listGroupContents, listGroups, listSections, setGroupFormat, setGroupQuantity } from '../db/groups';
import { listPriceHistory, listValueHistory, recordPrices } from '../db/history';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({
  Paths: { document: 'file:///new' },
  // Only "here.jpg" is on this phone.
  File: class { uri: string; constructor(...parts: string[]) { this.uri = parts.join('/'); } get exists() { return this.uri.endsWith('here.jpg'); } },
}));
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
    withTransactionAsync: async (work: () => Promise<void>) => {
      node.exec('BEGIN');
      try { await work(); node.exec('COMMIT'); } catch (error) { node.exec('ROLLBACK'); throw error; }
    },
  } as unknown as SQLiteDatabase;
  await initializeDatabase(db);
  return db;
}
const card = (name: string, quantity: number, extra: Partial<NewCard> = {}): NewCard => ({
  game: 'magic', name, nameEn: name, nameIt: null, externalId: `id-${name}`, source: 'scryfall', setName: 'Set A', collectorNumber: '1', rarity: null, colors: ['R', 'G'], typeLine: null,
  language: 'it', quantity, condition: 'Near Mint', foil: true, purchasePrice: 1.5, marketValue: null, imageUri: 'file:///x/card-photos/a.jpg', ...extra,
});
async function filled() {
  const db = await open();
  // A gap in the ids, as after a deletion.
  await db.runAsync('DELETE FROM cards WHERE id = ?', await addCard(db, card('Gone', 1)));
  const bolt = await addCard(db, card('Fulmine “è”; "x"', 3));
  const wanted = await addWantedCard(db, card('Wanted', 0));
  const group = await createGroup(db, 'magic', 'Elfi');
  await setGroupFormat(db, group, 'commander');
  const section = await createSection(db, group, 'Side');
  await setGroupQuantity(db, group, bolt, 2, section);
  await setGroupQuantity(db, group, wanted, 4, 0);
  await recordPrices(db, await listCards(db), { [bolt]: { price: 2.5 } } as never);
  return db;
}
const everything = async (db: SQLiteDatabase) => ({
  cards: await listCards(db, undefined, true), groups: await listGroups(db, 'magic'), sections: await listSections(db, 'magic'),
  contents: await listGroupContents(db, 'magic'), prices: await listPriceHistory(db), values: await listValueHistory(db),
});
const same = (uri: string | null) => uri;

describe('full backup', () => {
  it('brings everything back on another phone, over what was there', async () => {
    const source = await filled();
    const backup = readBackup(await createBackup(source, { hiddenGames: ['pokemon'], binderSort: 'name' }));
    expect(backupSummary(backup)).toEqual({ cards: 1, copies: 3, groups: 1 });
    expect(backup.settings).toMatchObject({ hiddenGames: ['pokemon'], binderSort: 'name' });
    const target = await open();
    await addCard(target, card('Old', 9));
    await createGroup(target, 'magic', 'Old group');
    await restoreBackup(target, backup, same);
    const before = await everything(source);
    expect(await everything(target)).toEqual(before);
    expect(before.cards).toHaveLength(2);
    expect(before.prices).toHaveLength(1);
    // New cards do not take the id of a restored one.
    expect(await addCard(target, card('New', 1))).toBeGreaterThan(Math.max(...before.cards.map((item) => item.id)));
  });
  it('puts the pictures of this phone', async () => {
    const target = await open();
    await restoreBackup(target, readBackup(await createBackup(await filled(), {})), () => null);
    expect((await listCards(target)).map((item) => item.imageUri)).toEqual([null]);
  });
  it('works empty and with thousands of cards', async () => {
    const target = await filled();
    await restoreBackup(target, readBackup(await createBackup(await open(), {})), same);
    expect((await everything(target)).cards).toEqual([]);
    const backup = readBackup(await createBackup(await filled(), {}));
    const [first] = backup.cards;
    backup.cards = Array.from({ length: 8000 }, (_, index) => ({ ...first, id: index + 1 }));
    await restoreBackup(target, backup, same);
    expect(await listCards(target)).toHaveLength(8000);
  });
  it('refuses wrong, cut, damaged and newer files', async () => {
    const content = await createBackup(await filled(), {});
    const changed = (change: (file: Record<string, any>) => void) => { const file = JSON.parse(content); change(file); return JSON.stringify(file); };
    for (const bad of ['', 'ciao', 'null', '[]', '{}', content.slice(0, -40), changed((file) => { file.app = 'Other'; }), changed((file) => { file.version = 2; }),
      changed((file) => { delete file.cards; }), changed((file) => { file.cards[0].quantity = -1; }), changed((file) => { file.cards[0].game = 'uno'; }), changed((file) => { file.groupCards = [null]; })]) {
      expect(() => readBackup(bad)).toThrow(/backup/i);
    }
  });
  it('drops leftovers of deleted cards', async () => {
    const file = JSON.parse(await createBackup(await filled(), {}));
    file.groupCards.push({ group_id: 1, section_id: 0, card_id: 999, quantity: 1 });
    file.prices.push({ card_id: 999, day: '2026-01-01', price: 1 });
    const backup = readBackup(JSON.stringify(file));
    expect(backup.groupCards).toHaveLength(2);
    expect(backup.prices).toHaveLength(1);
  });
  it('changes nothing when the restore fails half way', async () => {
    const target = await filled();
    const before = await everything(target);
    const backup = readBackup(await createBackup(await filled(), {}));
    // Two sections with one id: the cards are already replaced when this fails.
    backup.sections.push({ ...backup.sections[0] });
    await expect(restoreBackup(target, backup, () => null)).rejects.toThrow();
    expect(await everything(target)).toEqual(before);
  });
});

describe('pictures after a restore', () => {
  it('keeps web addresses and the files still on the phone', () => {
    expect(restoredImage('https://x.org/a.jpg')).toBe('https://x.org/a.jpg');
    expect(restoredImage('file:///old/card-photos/here.jpg')).toBe('file:///new/card-photos/here.jpg');
    for (const lost of [null, '', 'file:///old/card-photos/lost.jpg', 'file:///old/..', 'http://x.org/a.jpg']) expect(restoredImage(lost)).toBeNull();
  });
  it('finds the others again in the catalogs, and says how many it cannot', async () => {
    const db = await open();
    await addCard(db, card('Bolt', 1, { externalId: 'm1', imageUri: null }));
    await addCard(db, card('Pikachu', 1, { game: 'pokemon', externalId: 'sv1-1', imageUri: null }));
    await addCard(db, card('Lost', 1, { game: 'pokemon', externalId: 'sv1-2', imageUri: null }));
    await addCard(db, card('Typed by hand', 1, { externalId: null, source: null, imageUri: null }));
    globalThis.fetch = (async () => ({ ok: true, json: async () => ({ data: [{ id: 'm1', name: 'Bolt', set: 'aaa', set_name: 'Set A', collector_number: '1', lang: 'en', rarity: 'common', image_uris: { normal: 'https://x.org/bolt.jpg' } }] }) })) as unknown as typeof fetch;
    const pokemon = { getPrintings: async (wanted: { externalId: string }) => { if (wanted.externalId === 'sv1-2') throw new Error('offline'); return [{ ...wanted, imageUrl: 'https://x.org/pika.webp' }]; } };
    const progress: number[] = [];
    expect(await downloadMissingImages(db, { pokemon } as never, (done) => progress.push(done))).toBe(1);
    expect(progress).toEqual([1, 2, 3]);
    expect(Object.fromEntries((await listCards(db)).map((item) => [item.name, item.imageUri]))).toEqual({ Bolt: 'https://x.org/bolt.jpg', Pikachu: 'https://x.org/pika.webp', Lost: null, 'Typed by hand': null });
    expect((await cardsWithoutImage(db)).map((item) => item.name)).toEqual(['Lost']);
  });
});

describe('table for Excel', () => {
  it('uses Italian numbers and keeps names and numbers as written', async () => {
    const db = await open();
    const first = await addCard(db, card('Fulmine; "x"', 3, { collectorNumber: '4/12' }));
    await addCard(db, card('+2 Mace', 1, { foil: false, collectorNumber: '007', nameEn: null }));
    await addWantedCard(db, card('Wanted', 0));
    const lines = cardsCsv(await listCards(db), new Map([[first, 2.5]]), new Map([[first, ['Elfi', 'Rossi']]])).split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[0].startsWith('\uFEFFGioco;Nome;')).toBe(true);
    expect(lines[1]).toContain('Magic;"=""+2 Mace""";;Set A;"=""007""";;Italiano;Near Mint;No;1;;;;');
    expect(lines[2]).toContain('"Fulmine; ""x""";"Fulmine; ""x""";Set A;"=""4/12""";;Italiano;Near Mint;Sì;3;2,5;7,5;Elfi, Rossi;');
  });
});

it('drops the value of a game to zero once its last card is gone', async () => {
  const db = await open();
  const id = await addCard(db, card('Bolt', 1));
  await recordPrices(db, await listCards(db), { [id]: { price: 5 } }, new Date(2026, 0, 1));
  await recordPrices(db, [], {}, new Date(2026, 0, 2), ['magic', 'pokemon']);
  await recordPrices(db, [], {}, new Date(2026, 0, 3), ['magic', 'pokemon']);
  expect((await listValueHistory(db)).map(({ day, game, value }) => [day, game, value])).toEqual([['2026-01-01', 'magic', 5], ['2026-01-02', 'magic', 0]]);
});

it('leaves a restore in progress alone when the swap of the Yu-Gi-Oh! index fails', async () => {
  const db = await open();
  await db.withTransactionAsync(async () => {
    await addCard(db, card('Bolt', 1));
    await db.execAsync('SAVEPOINT ygo_swap; DROP TABLE ygo_cards;');
    await db.execAsync('ROLLBACK TO ygo_swap; RELEASE ygo_swap;');
  });
  expect(await listCards(db)).toHaveLength(1);
  expect(await db.getAllAsync('SELECT * FROM ygo_cards')).toEqual([]);
});
