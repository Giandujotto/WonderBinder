import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from './cards';

/**
 * Collections inside a game's binder ("Deck Elfi", "Da scambiare"…). Each collection has a main
 * part and, if wanted, named sections such as "Comandante", "Side list" or "Maybe list".
 * A card can sit in several collections and sections, each with its own number of copies (it may
 * be more than the copies owned: the app shows how many are missing).
 */
export type CardGroup = {
  id: number; game: GameId; name: string; createdAt: string;
  /** The format a deck is checked against (see decks/formats.ts); null for a plain collection. */
  format: string | null;
};
export type GroupSection = { id: number; groupId: number; name: string };
/** The main part of every collection: cards outside any named section. */
export const MAIN_SECTION = 0;
/** Copies of each card in one section, by card id. */
export type GroupContents = Map<number, number>;
/** Every section of a collection: section id (MAIN_SECTION for the main part) → its cards. */
export type GroupSections = Map<number, GroupContents>;

export async function initializeGroupTables(db: SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS card_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'group',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS group_sections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0
    );
  `);
  const groupColumns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(card_groups)');
  if (!groupColumns.some((column) => column.name === 'format')) await db.execAsync('ALTER TABLE card_groups ADD COLUMN format TEXT');
  // Before sections a card had one row per group: rebuild the table with the section in the key.
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(group_cards)');
  if (columns.length > 0 && !columns.some((column) => column.name === 'section_id')) {
    // One script in a transaction: withTransactionAsync can stall while the database is still opening.
    await db.execAsync(`
        BEGIN;
        CREATE TABLE group_cards_with_sections (
          group_id INTEGER NOT NULL,
          section_id INTEGER NOT NULL DEFAULT 0,
          card_id INTEGER NOT NULL,
          quantity INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY (group_id, section_id, card_id)
        );
        INSERT INTO group_cards_with_sections (group_id, section_id, card_id, quantity)
          SELECT group_id, 0, card_id, quantity FROM group_cards;
        DROP TABLE group_cards;
        ALTER TABLE group_cards_with_sections RENAME TO group_cards;
        COMMIT;
      `);
  }
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS group_cards (
      group_id INTEGER NOT NULL,
      section_id INTEGER NOT NULL DEFAULT 0,
      card_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (group_id, section_id, card_id)
    );
    CREATE INDEX IF NOT EXISTS group_cards_card_index ON group_cards(card_id);
  `);
}

type GroupRow = { id: number; game: GameId; name: string; created_at: string; format: string | null };

/** Turns the deck checks on for a format, or off with null. */
export async function setGroupFormat(db: SQLiteDatabase, id: number, format: string | null): Promise<void> {
  await db.runAsync('UPDATE card_groups SET format = ? WHERE id = ?', format, id);
}

export async function listGroups(db: SQLiteDatabase, game: GameId): Promise<CardGroup[]> {
  const rows = await db.getAllAsync<GroupRow>('SELECT id, game, name, created_at, format FROM card_groups WHERE game = ? ORDER BY created_at, id', game);
  return rows.map((row) => ({ id: row.id, game: row.game, name: row.name, createdAt: row.created_at, format: row.format }));
}

export async function createGroup(db: SQLiteDatabase, game: GameId, name: string): Promise<number> {
  const result = await db.runAsync('INSERT INTO card_groups (game, name) VALUES (?, ?)', game, name.trim());
  return result.lastInsertRowId;
}

export async function renameGroup(db: SQLiteDatabase, id: number, name: string): Promise<void> {
  await db.runAsync('UPDATE card_groups SET name = ? WHERE id = ?', name.trim(), id);
}

/** Deletes the collection only: its cards stay in the binder. */
export async function deleteGroup(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE group_id = ?', id);
  await db.runAsync('DELETE FROM group_sections WHERE group_id = ?', id);
  await db.runAsync('DELETE FROM card_groups WHERE id = ?', id);
}

/** Named sections of every collection of a game, in the order they were made. */
export async function listSections(db: SQLiteDatabase, game: GameId): Promise<GroupSection[]> {
  const rows = await db.getAllAsync<{ id: number; group_id: number; name: string }>(
    `SELECT s.id, s.group_id, s.name FROM group_sections s
     JOIN card_groups g ON g.id = s.group_id WHERE g.game = ? ORDER BY s.position, s.id`,
    game,
  );
  return rows.map((row) => ({ id: row.id, groupId: row.group_id, name: row.name }));
}

export async function createSection(db: SQLiteDatabase, groupId: number, name: string): Promise<number> {
  const result = await db.runAsync(
    'INSERT INTO group_sections (group_id, name, position) VALUES (?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM group_sections WHERE group_id = ?))',
    groupId, name.trim(), groupId,
  );
  return result.lastInsertRowId;
}

export async function renameSection(db: SQLiteDatabase, id: number, name: string): Promise<void> {
  await db.runAsync('UPDATE group_sections SET name = ? WHERE id = ?', name.trim(), id);
}

/** Deletes the section and its list: the cards stay in the binder and in the other sections. */
export async function deleteSection(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE section_id = ?', id);
  await db.runAsync('DELETE FROM group_sections WHERE id = ?', id);
}

/** Copies per card for every collection and section of a game: group id → section id → (card id → copies). */
export async function listGroupContents(db: SQLiteDatabase, game: GameId): Promise<Map<number, GroupSections>> {
  const rows = await db.getAllAsync<{ group_id: number; section_id: number; card_id: number; quantity: number }>(
    `SELECT gc.group_id, gc.section_id, gc.card_id, gc.quantity FROM group_cards gc
     JOIN card_groups g ON g.id = gc.group_id WHERE g.game = ?`,
    game,
  );
  const result = new Map<number, GroupSections>();
  for (const row of rows) {
    const sections = result.get(row.group_id) ?? new Map<number, GroupContents>();
    const contents = sections.get(row.section_id) ?? new Map<number, number>();
    contents.set(row.card_id, row.quantity);
    sections.set(row.section_id, contents);
    result.set(row.group_id, sections);
  }
  return result;
}

/** Collections a card belongs to, with its copies in each (all sections together). */
export async function groupsOfCard(db: SQLiteDatabase, cardId: number): Promise<Map<number, number>> {
  const rows = await db.getAllAsync<{ group_id: number; quantity: number }>(
    'SELECT group_id, SUM(quantity) AS quantity FROM group_cards WHERE card_id = ? GROUP BY group_id',
    cardId,
  );
  return new Map(rows.map((row) => [row.group_id, row.quantity]));
}

/** Puts cards in the main part of a collection; a card already there keeps its copies. */
export async function addCardsToGroup(db: SQLiteDatabase, groupId: number, cards: { id: number; quantity: number }[]): Promise<void> {
  for (const card of cards) {
    await db.runAsync(
      'INSERT OR IGNORE INTO group_cards (group_id, section_id, card_id, quantity) VALUES (?, ?, ?, ?)',
      groupId, MAIN_SECTION, card.id, Math.max(1, card.quantity),
    );
  }
}

/** Copies of a card in one section of a collection; 0 or less takes it out of that section. */
export async function setGroupQuantity(db: SQLiteDatabase, groupId: number, cardId: number, quantity: number, sectionId = MAIN_SECTION): Promise<void> {
  if (quantity <= 0) {
    await db.runAsync('DELETE FROM group_cards WHERE group_id = ? AND section_id = ? AND card_id = ?', groupId, sectionId, cardId);
    return;
  }
  await db.runAsync(
    `INSERT INTO group_cards (group_id, section_id, card_id, quantity) VALUES (?, ?, ?, ?)
     ON CONFLICT(group_id, section_id, card_id) DO UPDATE SET quantity = excluded.quantity`,
    groupId, sectionId, cardId, quantity,
  );
}

export async function removeCardsFromGroup(db: SQLiteDatabase, groupId: number, cardIds: number[], sectionId = MAIN_SECTION): Promise<void> {
  for (const id of cardIds) await db.runAsync('DELETE FROM group_cards WHERE group_id = ? AND section_id = ? AND card_id = ?', groupId, sectionId, id);
}

/** Takes a card out of a whole collection, every section included. */
export async function leaveGroup(db: SQLiteDatabase, groupId: number, cardId: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE group_id = ? AND card_id = ?', groupId, cardId);
}

/** When two rows of the same copy are merged, the collections follow the copy that stays. */
export async function moveGroupMemberships(db: SQLiteDatabase, fromCardId: number, toCardId: number): Promise<void> {
  await db.runAsync(
    `INSERT INTO group_cards (group_id, section_id, card_id, quantity)
     SELECT group_id, section_id, ?, quantity FROM group_cards WHERE card_id = ?
     ON CONFLICT(group_id, section_id, card_id) DO UPDATE SET quantity = group_cards.quantity + excluded.quantity`,
    toCardId, fromCardId,
  );
  await db.runAsync('DELETE FROM group_cards WHERE card_id = ?', fromCardId);
}

/** A card removed from the collection leaves every group. */
export async function forgetCardInGroups(db: SQLiteDatabase, cardId: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE card_id = ?', cardId);
}
