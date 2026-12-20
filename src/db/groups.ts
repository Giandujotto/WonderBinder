import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from './cards';

/**
 * Sub-binders: decks and free groups of cards inside a game's binder. A card can sit in several
 * groups, each with its own number of copies (for a deck, the copies it needs: it may be more than
 * the copies owned, and the app shows how many are missing).
 */
export type GroupKind = 'deck' | 'group';
export type CardGroup = { id: number; game: GameId; name: string; kind: GroupKind; createdAt: string };
/** Copies of each card in a group, by card id. */
export type GroupContents = Map<number, number>;

export async function initializeGroupTables(db: SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS card_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      game TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'group',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS group_cards (
      group_id INTEGER NOT NULL,
      card_id INTEGER NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (group_id, card_id)
    );
    CREATE INDEX IF NOT EXISTS group_cards_card_index ON group_cards(card_id);
  `);
}

type GroupRow = { id: number; game: GameId; name: string; kind: string; created_at: string };

export async function listGroups(db: SQLiteDatabase, game: GameId): Promise<CardGroup[]> {
  const rows = await db.getAllAsync<GroupRow>('SELECT * FROM card_groups WHERE game = ? ORDER BY created_at, id', game);
  return rows.map((row) => ({ id: row.id, game: row.game, name: row.name, kind: row.kind === 'deck' ? 'deck' : 'group', createdAt: row.created_at }));
}

export async function createGroup(db: SQLiteDatabase, game: GameId, name: string, kind: GroupKind): Promise<number> {
  const result = await db.runAsync('INSERT INTO card_groups (game, name, kind) VALUES (?, ?, ?)', game, name.trim(), kind);
  return result.lastInsertRowId;
}

export async function updateGroup(db: SQLiteDatabase, id: number, name: string, kind: GroupKind): Promise<void> {
  await db.runAsync('UPDATE card_groups SET name = ?, kind = ? WHERE id = ?', name.trim(), kind, id);
}

/** Deletes the group only: its cards stay in the binder. */
export async function deleteGroup(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE group_id = ?', id);
  await db.runAsync('DELETE FROM card_groups WHERE id = ?', id);
}

/** Copies per card for every group of a game: group id → (card id → copies). */
export async function listGroupContents(db: SQLiteDatabase, game: GameId): Promise<Map<number, GroupContents>> {
  const rows = await db.getAllAsync<{ group_id: number; card_id: number; quantity: number }>(
    `SELECT gc.group_id, gc.card_id, gc.quantity FROM group_cards gc
     JOIN card_groups g ON g.id = gc.group_id WHERE g.game = ?`,
    game,
  );
  const result = new Map<number, GroupContents>();
  for (const row of rows) {
    const contents = result.get(row.group_id) ?? new Map<number, number>();
    contents.set(row.card_id, row.quantity);
    result.set(row.group_id, contents);
  }
  return result;
}

/** Groups a card belongs to, with its copies in each. */
export async function groupsOfCard(db: SQLiteDatabase, cardId: number): Promise<Map<number, number>> {
  const rows = await db.getAllAsync<{ group_id: number; quantity: number }>('SELECT group_id, quantity FROM group_cards WHERE card_id = ?', cardId);
  return new Map(rows.map((row) => [row.group_id, row.quantity]));
}

/** Puts cards in a group; a card already there keeps its copies. */
export async function addCardsToGroup(db: SQLiteDatabase, groupId: number, cards: { id: number; quantity: number }[]): Promise<void> {
  for (const card of cards) {
    await db.runAsync('INSERT OR IGNORE INTO group_cards (group_id, card_id, quantity) VALUES (?, ?, ?)', groupId, card.id, Math.max(1, card.quantity));
  }
}

/** Copies of a card in a group; 0 or less takes it out of the group. */
export async function setGroupQuantity(db: SQLiteDatabase, groupId: number, cardId: number, quantity: number): Promise<void> {
  if (quantity <= 0) {
    await db.runAsync('DELETE FROM group_cards WHERE group_id = ? AND card_id = ?', groupId, cardId);
    return;
  }
  await db.runAsync(
    'INSERT INTO group_cards (group_id, card_id, quantity) VALUES (?, ?, ?) ON CONFLICT(group_id, card_id) DO UPDATE SET quantity = excluded.quantity',
    groupId, cardId, quantity,
  );
}

export async function removeCardsFromGroup(db: SQLiteDatabase, groupId: number, cardIds: number[]): Promise<void> {
  for (const id of cardIds) await db.runAsync('DELETE FROM group_cards WHERE group_id = ? AND card_id = ?', groupId, id);
}

/** When two rows of the same copy are merged, the groups follow the copy that stays. */
export async function moveGroupMemberships(db: SQLiteDatabase, fromCardId: number, toCardId: number): Promise<void> {
  await db.runAsync(
    `INSERT INTO group_cards (group_id, card_id, quantity)
     SELECT group_id, ?, quantity FROM group_cards WHERE card_id = ?
     ON CONFLICT(group_id, card_id) DO UPDATE SET quantity = group_cards.quantity + excluded.quantity`,
    toCardId, fromCardId,
  );
  await db.runAsync('DELETE FROM group_cards WHERE card_id = ?', fromCardId);
}

/** A card removed from the collection leaves every group. */
export async function forgetCardInGroups(db: SQLiteDatabase, cardId: number): Promise<void> {
  await db.runAsync('DELETE FROM group_cards WHERE card_id = ?', cardId);
}
