import type { SQLiteDatabase } from 'expo-sqlite';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import { initializeYugiohIndexTables } from '../catalog/yugiohIndex';
import { initializeAlertTables } from './alerts';
import { forgetHistory, initializeHistoryTables } from './history';
import { forgetCardInGroups, initializeGroupTables, moveGroupMemberships } from './groups';

export const GAMES = [
  { id: 'magic', label: 'Magic', fullLabel: 'Magic: The Gathering', shortLabel: 'MTG', color: '#8FD3C1', surface: '#1E2B2A', border: '#2F4643', symbol: '✦' },
  { id: 'yugioh', label: 'Yu-Gi-Oh!', fullLabel: 'Yu-Gi-Oh! TCG', shortLabel: 'YGO', color: '#C7B2F0', surface: '#26223A', border: '#3E3660', symbol: '◈' },
  { id: 'onepiece', label: 'One Piece', fullLabel: 'One Piece Card Game', shortLabel: 'OP', color: '#F2A28F', surface: '#33231F', border: '#5A3A33', symbol: '☠' },
  { id: 'pokemon', label: 'Pokémon', fullLabel: 'Pokémon GCC', shortLabel: 'PKM', color: '#F0CD72', surface: '#322B1A', border: '#57492A', symbol: '◓' },
  { id: 'lorcana', label: 'Lorcana', fullLabel: 'Disney Lorcana', shortLabel: 'LOR', color: '#8DB8F0', surface: '#1C2738', border: '#2F4563', symbol: '❖' },
  { id: 'riftbound', label: 'Riftbound', fullLabel: 'Riftbound: League of Legends', shortLabel: 'RB', color: '#E3A8CF', surface: '#33202E', border: '#5A3850', symbol: '✶' },
] as const;

export type GameId = (typeof GAMES)[number]['id'];
export type Game = (typeof GAMES)[number];

/** What a game looks like in lists, also for games announced but without a binder yet. */
export type GameLook = Record<'label' | 'fullLabel' | 'shortLabel' | 'color' | 'surface' | 'border' | 'symbol', string>;

export function getGame(id: string | undefined): Game {
  return GAMES.find((game) => game.id === id) ?? GAMES[0];
}

export const CONDITIONS = [
  { id: 'Mint', short: 'M' },
  { id: 'Near Mint', short: 'NM' },
  { id: 'Excellent', short: 'EX' },
  { id: 'Good', short: 'GD' },
  { id: 'Light Played', short: 'LP' },
  { id: 'Played', short: 'PL' },
  { id: 'Poor', short: 'PO' },
] as const;

/** Printed languages offered when adding a card. One Piece is printed in English, Japanese and French. */
export const LANGUAGES = [
  { id: 'it', label: 'Italiano' },
  { id: 'en', label: 'Inglese' },
  { id: 'fr', label: 'Francese' },
  { id: 'de', label: 'Tedesco' },
  { id: 'es', label: 'Spagnolo' },
  { id: 'pt', label: 'Portoghese' },
  { id: 'ja', label: 'Giapponese' },
] as const;

/** Games printed in few languages. */
const PRINTED_IN: Partial<Record<GameId, readonly string[]>> = {
  onepiece: ['en', 'ja', 'fr'],
  lorcana: ['it', 'en', 'fr', 'de', 'ja'],
  riftbound: ['en', 'fr'],
};

export function languagesFor(game: GameId) {
  const printed = PRINTED_IN[game];
  return printed ? LANGUAGES.filter((language) => printed.includes(language.id)) : LANGUAGES;
}

export type BinderCard = {
  id: number;
  game: GameId;
  /** Display name: Italian when known, otherwise English. */
  name: string;
  nameEn: string | null;
  nameIt: string | null;
  /** Catalog identifier (Scryfall id, Konami passcode, TCGdex id, OPTCG id). */
  externalId: string | null;
  /** Catalog the card was selected from, e.g. "scryfall". Null for manual entries. */
  source: string | null;
  /** Printed language of the owned copy, e.g. "it" or "en". */
  language: string | null;
  setName: string | null;
  collectorNumber: string | null;
  rarity: string | null;
  colors: string[] | null;
  typeLine: string | null;
  quantity: number;
  condition: string;
  /** Foil (or holo/reverse) copy. Yu-Gi-Oh! ignores it: the rarity already says it. */
  foil: boolean;
  purchasePrice: number | null;
  imageUri: string | null;
  createdAt: string;
};

export type NewCard = Omit<BinderCard, 'id' | 'createdAt'>;

type CardRow = {
  id: number;
  game: GameId;
  name: string;
  name_en: string | null;
  name_it: string | null;
  external_id: string | null;
  source: string | null;
  language: string | null;
  set_name: string | null;
  collector_number: string | null;
  rarity: string | null;
  color_identity: string | null;
  type_line: string | null;
  quantity: number;
  condition: string;
  foil: number | null;
  purchase_price: number | null;
  image_uri: string | null;
  created_at: string;
};

function parseColors(value: string | null): string[] | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

function mapCard(row: CardRow): BinderCard {
  return {
    id: row.id,
    game: row.game,
    name: row.name,
    nameEn: row.name_en,
    nameIt: row.name_it,
    externalId: row.external_id,
    source: row.source,
    language: row.language,
    setName: row.set_name,
    collectorNumber: row.collector_number,
    rarity: row.rarity,
    colors: parseColors(row.color_identity),
    typeLine: row.type_line,
    quantity: row.quantity,
    condition: row.condition,
    foil: Boolean(row.foil),
    purchasePrice: row.purchase_price,
    imageUri: row.image_uri,
    createdAt: row.created_at,
  };
}

export async function initializeDatabase(db: SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      name TEXT NOT NULL,
      set_name TEXT,
      collector_number TEXT,
      rarity TEXT,
      color_identity TEXT,
      type_line TEXT,
      quantity INTEGER NOT NULL DEFAULT 1,
      condition TEXT NOT NULL DEFAULT 'Near Mint',
      purchase_price REAL,
      image_uri TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE INDEX IF NOT EXISTS cards_game_index ON cards(game);
    CREATE INDEX IF NOT EXISTS cards_game_created_index ON cards(game, created_at);
  `);
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(cards)');
  const existingColumns = new Set(columns.map((column) => column.name));
  for (const [name, definition] of [
    ['rarity', 'TEXT'],
    ['color_identity', 'TEXT'],
    ['type_line', 'TEXT'],
    ['name_en', 'TEXT'],
    ['name_it', 'TEXT'],
    ['external_id', 'TEXT'],
    ['source', 'TEXT'],
    ['language', 'TEXT'],
    ['foil', 'INTEGER NOT NULL DEFAULT 0'],
  ]) {
    if (!existingColumns.has(name)) await db.execAsync(`ALTER TABLE cards ADD COLUMN ${name} ${definition}`);
  }
  // What a card does in play (text, legality…), kept for offline use: see catalog/gameData.ts.
  await db.execAsync('CREATE TABLE IF NOT EXISTS card_data (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)');
  await initializeHistoryTables(db);
  await initializeAlertTables(db);
  await initializeGroupTables(db);
  await pruneWantedCards(db);
  await initializeYugiohIndexTables(db);
  await tidyOnePiece(db);
}

/** One Piece copies are no longer foil or not, and their prices are now European: the old US ones would look like jumps. */
async function tidyOnePiece(db: SQLiteDatabase): Promise<void> {
  const foil = await db.getAllAsync<CardRow>("SELECT * FROM cards WHERE game = 'onepiece' AND foil = 1");
  for (const row of foil) await updateCard(db, { ...mapCard(row), foil: false });
  const version = (await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version'))?.user_version ?? 0;
  if (version < 2) {
    // Card data saved before the One Piece formats and Genesys: read again, the old copy serving offline.
    await db.execAsync("UPDATE card_data SET updated_at = 0 WHERE id LIKE 'onepiece:%' OR id LIKE 'yugioh:%'");
  }
  if (version < 1) await db.execAsync(`
    DELETE FROM price_history WHERE card_id IN (SELECT id FROM cards WHERE game = 'onepiece');
    DELETE FROM price_alerts WHERE card_id IN (SELECT id FROM cards WHERE game = 'onepiece');
    DELETE FROM value_history WHERE game = 'onepiece';
  `);
  if (version < 2) await db.execAsync('PRAGMA user_version = 2');
}

/**
 * All cards, newest first; with a game, only that binder's. Cards wanted by a deck but not owned are
 * rows with no copies: left out unless asked for.
 */
export async function listCards(db: SQLiteDatabase, game?: GameId, withWanted = false): Promise<BinderCard[]> {
  const owned = withWanted ? '' : 'AND quantity > 0';
  const rows = game
    ? await db.getAllAsync<CardRow>(`SELECT * FROM cards WHERE game = ? ${owned} ORDER BY created_at DESC, id DESC`, game)
    : await db.getAllAsync<CardRow>(`SELECT * FROM cards WHERE 1 ${owned} ORDER BY created_at DESC, id DESC`);
  return rows.map(mapCard);
}

export async function getCard(db: SQLiteDatabase, id: number): Promise<BinderCard | null> {
  const row = await db.getFirstAsync<CardRow>('SELECT * FROM cards WHERE id = ?', id);
  return row ? mapCard(row) : null;
}

function cardParams(card: NewCard) {
  return [
    card.game,
    card.name.trim(),
    card.nameEn,
    card.nameIt,
    card.externalId,
    card.source,
    card.language,
    card.setName,
    card.collectorNumber,
    card.rarity,
    card.colors ? JSON.stringify(card.colors) : null,
    card.typeLine,
    card.quantity,
    card.condition,
    card.foil ? 1 : 0,
    card.purchasePrice,
    card.imageUri,
  ] as const;
}

/**
 * The row of the same copy already in the binder: same game, card and printing (catalog id, or name
 * for hand-typed cards), set, number, language, condition and finish. Yu-Gi-Oh! also compares the
 * rarity: one number is printed in many.
 */
export async function findSameCopy(db: SQLiteDatabase, card: NewCard, exceptId?: number): Promise<BinderCard | null> {
  const row = await db.getFirstAsync<CardRow>(
    `SELECT * FROM cards
     WHERE game = ?
       AND (CASE WHEN ? IS NULL THEN external_id IS NULL AND lower(name) = lower(?) ELSE external_id = ? END)
       AND set_name IS ? AND collector_number IS ? AND language IS ? AND condition = ? AND foil = ?
       AND (game <> 'yugioh' OR rarity IS ?)
       AND id IS NOT ?
     ORDER BY id LIMIT 1`,
    card.game,
    card.externalId, card.name.trim(), card.externalId,
    card.setName, card.collectorNumber, card.language, card.condition, card.foil ? 1 : 0,
    card.rarity,
    exceptId ?? null,
  );
  return row ? mapCard(row) : null;
}

/** Adds a card, or adds its copies to the same copy already in the binder. Returns true when merged. */
export async function addOrMergeCard(db: SQLiteDatabase, card: NewCard): Promise<boolean> {
  const same = await findSameCopy(db, card);
  if (!same) {
    await addCard(db, card);
    return false;
  }
  if (same.quantity === 0) {
    // Wanted by a deck until now: it enters the binder today, with the picture just downloaded.
    await db.runAsync('UPDATE cards SET quantity = ?, image_uri = COALESCE(?, image_uri), created_at = CURRENT_TIMESTAMP WHERE id = ?', card.quantity, card.imageUri, same.id);
    if (card.imageUri && same.imageUri && card.imageUri !== same.imageUri) deleteLocalImage(same.imageUri);
    return false;
  }
  await db.runAsync('UPDATE cards SET quantity = quantity + ? WHERE id = ?', card.quantity, same.id);
  // The new download is not needed: the row keeps its own image.
  if (card.imageUri && card.imageUri !== same.imageUri) deleteLocalImage(card.imageUri);
  return true;
}

/**
 * The row of a card a deck wants but the binder does not have (no copies). An identical copy, owned or
 * wanted, is used as it is. Returns its id.
 */
export async function addWantedCard(db: SQLiteDatabase, card: NewCard): Promise<number> {
  const same = await findSameCopy(db, card);
  return same ? same.id : addCard(db, { ...card, quantity: 0 });
}

/** Wanted cards that no collection holds any more disappear. */
export async function pruneWantedCards(db: SQLiteDatabase): Promise<void> {
  const rows = await db.getAllAsync<{ id: number }>('SELECT id FROM cards WHERE quantity = 0 AND id NOT IN (SELECT card_id FROM group_cards)');
  await removeCards(db, rows.map((row) => row.id));
}

/** Replaces the picture of a saved card (e.g. CardTrader's image of its exact version). */
export async function setCardImage(db: SQLiteDatabase, id: number, imageUri: string): Promise<void> {
  const previous = await getCard(db, id);
  await db.runAsync('UPDATE cards SET image_uri = ? WHERE id = ?', imageUri, id);
  if (previous?.imageUri && previous.imageUri !== imageUri) deleteLocalImage(previous.imageUri);
}

/** Changes the number of copies; 0 or less removes the card. */
export async function setCardQuantity(db: SQLiteDatabase, id: number, quantity: number): Promise<void> {
  if (quantity <= 0) {
    await removeCard(db, id);
    return;
  }
  await db.runAsync('UPDATE cards SET quantity = ? WHERE id = ?', quantity, id);
}

/** Removes several cards at once (and their saved images). */
export async function removeCards(db: SQLiteDatabase, ids: number[]): Promise<void> {
  for (const id of ids) await removeCard(db, id);
}

export async function addCard(db: SQLiteDatabase, card: NewCard): Promise<number> {
  const result = await db.runAsync(
    `INSERT INTO cards (
      game, name, name_en, name_it, external_id, source, language, set_name, collector_number, rarity,
      color_identity, type_line, quantity, condition, foil, purchase_price, image_uri
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ...cardParams(card),
  );
  return result.lastInsertRowId;
}

/**
 * Saves an edited card. If the edit makes it identical to another row (e.g. same condition now),
 * the copies are moved onto that row and this one is removed. Returns the id that holds the card.
 */
export async function updateCard(db: SQLiteDatabase, card: BinderCard): Promise<number> {
  const same = await findSameCopy(db, card, card.id);
  if (same) {
    await db.runAsync('UPDATE cards SET quantity = quantity + ? WHERE id = ?', card.quantity, same.id);
    await moveGroupMemberships(db, card.id, same.id);
    await removeCard(db, card.id);
    if (card.imageUri && card.imageUri !== same.imageUri) deleteLocalImage(card.imageUri);
    return same.id;
  }
  const previous = await getCard(db, card.id);
  // Another printing has another price: its trend starts again.
  if (previous && samePriceKey(previous) !== samePriceKey(card)) await forgetHistory(db, card.id);
  if (previous?.quantity === 0 && card.quantity > 0) await db.runAsync('UPDATE cards SET created_at = CURRENT_TIMESTAMP WHERE id = ?', card.id);
  await db.runAsync(
    `UPDATE cards SET
      game = ?, name = ?, name_en = ?, name_it = ?, external_id = ?, source = ?, language = ?, set_name = ?,
      collector_number = ?, rarity = ?, color_identity = ?, type_line = ?, quantity = ?, condition = ?,
      foil = ?, purchase_price = ?, image_uri = ?
    WHERE id = ?`,
    ...cardParams(card),
    card.id,
  );
  if (previous?.imageUri && previous.imageUri !== card.imageUri) deleteLocalImage(previous.imageUri);
  return card.id;
}

/** What decides the price of a copy. */
const samePriceKey = (card: BinderCard) => [card.externalId, card.setName, card.collectorNumber, card.rarity, card.language, card.condition, card.foil].join('|');

/**
 * Removes a card from the binder, its collections and the price history.
 */
export async function removeCard(db: SQLiteDatabase, id: number): Promise<void> {
  const card = await getCard(db, id);
  await db.runAsync('DELETE FROM cards WHERE id = ?', id);
  await forgetHistory(db, id);
  await forgetCardInGroups(db, id);
  if (card?.imageUri) deleteLocalImage(card.imageUri);
}

/** Removes a photo or cached catalog image saved by the app; remote URLs are left alone. */
function deleteLocalImage(uri: string) {
  if (Platform.OS === 'web' || !uri.startsWith('file:') || !uri.includes('card-photos')) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (error) {
    console.warn('Unable to delete card image', error);
  }
}
