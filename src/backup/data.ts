import type { SQLiteDatabase } from 'expo-sqlite';
import { GAMES, type GameId } from '../db/cards';

/** Raised when the shape of the file changes; older files must stay readable. */
const VERSION = 1;
const APP = 'WonderBinder';

type Row = Record<string, string | number | null>;
/** Settings kept with the collection. The CardTrader token is a secret and never goes in the file. */
export type BackupSettings = { hiddenGames?: GameId[]; binderSort?: string; priceSource?: string; magicExtras?: string; priceAlert?: string };
export type Backup = {
  createdAt: string;
  cards: Row[];
  groups: Row[];
  sections: Row[];
  groupCards: Row[];
  prices: Row[];
  values: Row[];
  settings: BackupSettings;
};

type Kind = 'id' | 'count' | 'number' | 'text' | 'game' | 'day';
type Column = { name: string; kind: Kind; required?: boolean; fallback?: string | number };
const text = (name: string): Column => ({ name, kind: 'text' });

/** The tables of the backup, with the columns saved and what a valid value is. */
const TABLES = {
  cards: { table: 'cards', columns: [
    { name: 'id', kind: 'id', required: true }, { name: 'game', kind: 'game', required: true }, { name: 'name', kind: 'text', required: true },
    text('name_en'), text('name_it'), text('external_id'), text('source'), text('language'), text('set_name'), text('collector_number'), text('rarity'), text('color_identity'), text('type_line'),
    { name: 'quantity', kind: 'count', required: true }, { name: 'condition', kind: 'text', fallback: 'Near Mint' }, { name: 'foil', kind: 'count', fallback: 0 },
    { name: 'purchase_price', kind: 'number' }, text('image_uri'), { name: 'created_at', kind: 'text', required: true },
  ] },
  groups: { table: 'card_groups', columns: [
    { name: 'id', kind: 'id', required: true }, { name: 'game', kind: 'game', required: true }, { name: 'name', kind: 'text', required: true },
    { name: 'kind', kind: 'text', fallback: 'group' }, { name: 'created_at', kind: 'text', required: true }, text('format'),
  ] },
  sections: { table: 'group_sections', columns: [
    { name: 'id', kind: 'id', required: true }, { name: 'group_id', kind: 'id', required: true }, { name: 'name', kind: 'text', required: true }, { name: 'position', kind: 'count', fallback: 0 },
  ] },
  groupCards: { table: 'group_cards', columns: [
    { name: 'group_id', kind: 'id', required: true }, { name: 'section_id', kind: 'count', required: true }, { name: 'card_id', kind: 'id', required: true }, { name: 'quantity', kind: 'count', required: true },
  ] },
  prices: { table: 'price_history', columns: [
    { name: 'card_id', kind: 'id', required: true }, { name: 'day', kind: 'day', required: true }, { name: 'price', kind: 'number', required: true }, { name: 'source', kind: 'text', fallback: 'cardmarket' },
  ] },
  values: { table: 'value_history', columns: [
    { name: 'day', kind: 'day', required: true }, { name: 'game', kind: 'game', required: true }, { name: 'value', kind: 'number', required: true }, { name: 'copies', kind: 'count', required: true }, { name: 'source', kind: 'text', fallback: 'cardmarket' },
  ] },
} satisfies Record<string, { table: string; columns: Column[] }>;
type TableKey = keyof typeof TABLES;
const KEYS = Object.keys(TABLES) as TableKey[];

/** Everything the user has made, as the text of a backup file. */
export async function createBackup(db: SQLiteDatabase, settings: BackupSettings, now = new Date()): Promise<string> {
  const tables = {} as Record<TableKey, Row[]>;
  for (const key of KEYS) {
    const { table, columns } = TABLES[key];
    tables[key] = await db.getAllAsync<Row>(`SELECT ${columns.map((column) => column.name).join(', ')} FROM ${table} ORDER BY 1, 2`);
  }
  return JSON.stringify({ app: APP, version: VERSION, createdAt: now.toISOString(), ...tables, settings });
}

const isGame = (value: unknown): value is GameId => GAMES.some((game) => game.id === value);

const VALID: Record<Kind, (value: unknown) => boolean> = {
  id: (value) => Number.isSafeInteger(value) && (value as number) > 0,
  count: (value) => Number.isSafeInteger(value) && (value as number) >= 0,
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  text: (value) => typeof value === 'string',
  game: isGame,
  day: (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value),
};

function readRow(value: unknown, columns: Column[]): Row | null {
  if (typeof value !== 'object' || value === null) return null;
  const source = value as Record<string, unknown>;
  const row: Row = {};
  for (const { name, kind, required, fallback } of columns) {
    if (VALID[kind](source[name])) row[name] = source[name] as string | number;
    else if (required) return null;
    else row[name] = fallback ?? null;
  }
  return row;
}

/** Reads a backup file. Throws a message for the user when it is not one, or when part of it is damaged. */
export function readBackup(content: string): Backup {
  let file: Record<string, unknown>;
  try {
    file = JSON.parse(content.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch {
    throw new Error('Questo file non è un backup di WonderBinder, oppure è incompleto.');
  }
  if (file?.app !== APP || typeof file.version !== 'number') throw new Error('Questo file non è un backup di WonderBinder.');
  if (file.version > VERSION) throw new Error('Questo backup viene da una versione più recente dell’app: aggiornala e riprova.');
  const read = (key: TableKey): Row[] => {
    const rows = file[key];
    // A missing or broken part is refused, never restored as if it were empty.
    if (!Array.isArray(rows)) throw new Error('Il backup è danneggiato: non ho cambiato nulla.');
    return rows.map((value) => {
      const row = readRow(value, TABLES[key].columns);
      if (!row) throw new Error('Il backup è danneggiato: non ho cambiato nulla.');
      return row;
    });
  };
  const [cards, groups, sections] = [read('cards'), read('groups'), read('sections')];
  const ids = (rows: Row[]) => new Set(rows.map((row) => row.id));
  const [cardIds, groupIds, sectionIds] = [ids(cards), ids(groups), ids(sections)];
  const settings = (typeof file.settings === 'object' && file.settings !== null ? file.settings : {}) as Record<string, unknown>;
  const setting = (key: string) => (typeof settings[key] === 'string' ? settings[key] : undefined);
  return {
    createdAt: typeof file.createdAt === 'string' ? file.createdAt : '',
    cards,
    groups,
    // Leftovers of deleted cards and collections are not brought back.
    sections: sections.filter((row) => groupIds.has(row.group_id)),
    groupCards: read('groupCards').filter((row) => cardIds.has(row.card_id) && groupIds.has(row.group_id) && (row.section_id === 0 || sectionIds.has(row.section_id))),
    prices: read('prices').filter((row) => cardIds.has(row.card_id)),
    values: read('values'),
    settings: {
      hiddenGames: Array.isArray(settings.hiddenGames) ? settings.hiddenGames.filter(isGame) : undefined,
      binderSort: setting('binderSort'),
      priceSource: setting('priceSource'),
      magicExtras: setting('magicExtras'),
      priceAlert: setting('priceAlert'),
    },
  };
}

/** What a backup holds, to show before restoring. */
export function backupSummary(backup: Pick<Backup, 'cards' | 'groups'>) {
  const owned = backup.cards.filter((card) => Number(card.quantity) > 0);
  return { cards: owned.length, copies: owned.reduce((sum, card) => sum + Number(card.quantity), 0), groups: backup.groups.length };
}

/**
 * Replaces everything in the database with the backup: all of it or, if anything fails, nothing.
 * `imageOf` says which picture a card gets here: files saved on another phone do not exist on this one.
 */
export async function restoreBackup(db: SQLiteDatabase, backup: Backup, imageOf: (uri: string | null) => string | null): Promise<void> {
  const rows: Record<TableKey, Row[]> = { ...backup, cards: backup.cards.map((card) => ({ ...card, image_uri: imageOf(card.image_uri as string | null) })) };
  await db.withTransactionAsync(async () => {
    // Alerts are found again from the prices: the old ones belong to other cards.
    await db.runAsync('DELETE FROM price_alerts');
    for (const key of KEYS) {
      const { table, columns } = TABLES[key];
      const names = columns.map((column) => column.name);
      await db.runAsync(`DELETE FROM ${table}`);
      // One statement for the whole table: thousands of cards take a moment, not a minute.
      await db.runAsync(
        `INSERT INTO ${table} (${names.join(', ')}) SELECT ${names.map((name) => `json_extract(value, '$.${name}')`).join(', ')} FROM json_each(?)`,
        JSON.stringify(rows[key]),
      );
    }
  });
}
