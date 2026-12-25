import type { SQLiteDatabase } from 'expo-sqlite';
import { lookAlikeKey, matchYugiohSet, matchYugiohTail, type YugiohCode } from '../scanner/codes';
import { normalizeText, MAX_RESULTS, searchWords } from './cache';
import type { CatalogCard } from './types';
import { YGO_INDEX_MAX_AGE, YGO_INDEX_URL } from './config';

/** Compact index format produced by scripts/build-yugioh-index.mjs. */
type IndexFile = {
  version: number;
  generatedAt: string;
  sets: [name: string, date: string][];
  rarities: string[];
  cards: [id: string, en: string, it: string | null, type: string | null, prints: [number: string, set: number, rarity: number, italian: 0 | 1, art?: number][]][];
};

export type YugiohIndexCard = { id: string; nameEn: string; nameIt: string | null; typeLine: string | null };
/** `art` is the artwork: 1 for the usual one, 2, 3… for alternates (Rarity Collection and others). */
export type YugiohIndexPrint = { setNumber: string; setName: string; rarity: string; language: 'it' | 'en'; released: string; art: number };

const CARDS_TABLE = (name: string) => `
    CREATE TABLE IF NOT EXISTS ${name} (
      id TEXT PRIMARY KEY NOT NULL,
      name_en TEXT NOT NULL,
      name_it TEXT,
      type_line TEXT,
      search TEXT NOT NULL
    );`;
const PRINTS_TABLE = (name: string) => `
    CREATE TABLE IF NOT EXISTS ${name} (
      card_id TEXT NOT NULL,
      set_number TEXT NOT NULL,
      set_name TEXT NOT NULL,
      rarity TEXT,
      language TEXT NOT NULL,
      released TEXT,
      art INTEGER NOT NULL DEFAULT 1
    );`;

export async function initializeYugiohIndexTables(db: SQLiteDatabase) {
  await db.execAsync(`
    ${CARDS_TABLE('ygo_cards')}
    ${PRINTS_TABLE('ygo_prints')}
    CREATE INDEX IF NOT EXISTS ygo_prints_card ON ygo_prints(card_id);
    CREATE INDEX IF NOT EXISTS ygo_prints_number ON ygo_prints(set_number);
    CREATE TABLE IF NOT EXISTS ygo_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
    DROP TABLE IF EXISTS ygo_cards_next;
    DROP TABLE IF EXISTS ygo_prints_next;
  `);
  // Indexes saved before artworks were tracked: the column is added, the next download fills it.
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(ygo_prints)');
  if (!columns.some((column) => column.name === 'art')) {
    await db.execAsync('ALTER TABLE ygo_prints ADD COLUMN art INTEGER NOT NULL DEFAULT 1');
  }
}

async function readMeta(db: SQLiteDatabase, key: string) {
  const row = await db.getFirstAsync<{ value: string | null }>('SELECT value FROM ygo_meta WHERE key = ?', key);
  return row?.value ?? null;
}

async function insertChunks(db: SQLiteDatabase, table: string, columns: string[], rows: (string | null)[][]) {
  // Large multi-row statements: few commits even without an enclosing transaction.
  const perStatement = Math.floor(6000 / columns.length);
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  for (let start = 0; start < rows.length; start += perStatement) {
    const chunk = rows.slice(start, start + perStatement);
    await db.runAsync(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${chunk.map(() => placeholder).join(', ')}`,
      chunk.flat(),
    );
  }
}

/** What the scanner looks up at every read, kept in memory until a new index is downloaded. */
type ScannerLists = {
  sets: Set<string>;
  /** Sets by lookAlikeKey, for codes with misread characters. */
  setsByLook: Map<string, string>;
  /** Card ids by name without spaces and punctuation, in both languages. */
  idsByName: Map<string, string[]>;
  /** Numbers of each set, loaded the first time the set is read. */
  tails: Map<string, string[]>;
};
let scannerLists: Promise<ScannerLists> | null = null;

/** OCR drops apostrophes and spaces ("DELL INCUBO"): names are compared without them. */
const nameKey = (name: string | null) => normalizeText(name).replace(/[^a-z0-9]/g, '');

function loadScannerLists(db: SQLiteDatabase): Promise<ScannerLists> {
  scannerLists ??= (async () => {
    const [prefixes, names] = await Promise.all([
      db.getAllAsync<{ prefix: string }>("SELECT DISTINCT substr(set_number, 1, instr(set_number, '-') - 1) AS prefix FROM ygo_prints WHERE instr(set_number, '-') > 1"),
      db.getAllAsync<{ id: string; name_en: string; name_it: string | null }>('SELECT id, name_en, name_it FROM ygo_cards'),
    ]);
    const idsByName = new Map<string, string[]>();
    for (const row of names) {
      for (const key of new Set([nameKey(row.name_en), nameKey(row.name_it)])) {
        if (key) idsByName.set(key, [...(idsByName.get(key) ?? []), row.id]);
      }
    }
    return {
      sets: new Set(prefixes.map((row) => row.prefix)),
      setsByLook: new Map(prefixes.map((row) => [lookAlikeKey(row.prefix), row.prefix])),
      idsByName,
      tails: new Map<string, string[]>(),
    };
  })().catch((error: unknown) => {
    scannerLists = null;
    throw error;
  });
  return scannerLists;
}

async function downloadIndex(db: SQLiteDatabase) {
  const response = await fetch(YGO_INDEX_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Indice Yu-Gi-Oh! non scaricabile (${response.status}).`);
  const index = (await response.json()) as IndexFile;
  if (index.version !== 1 || !Array.isArray(index.cards)) throw new Error('Formato indice Yu-Gi-Oh! non riconosciuto.');

  const cards = index.cards.map(([id, en, it, type]) => [id, en, it, type, `${normalizeText(en)}\n${normalizeText(it)}`]);
  const prints = index.cards.flatMap(([id, , , , cardPrints]) => cardPrints.map(([number, set, rarity, italian, art]) => [
    id,
    number,
    index.sets[set]?.[0] ?? '',
    index.rarities[rarity] || null,
    italian ? 'it' : 'en',
    index.sets[set]?.[1] || null,
    String(art && art > 1 ? art : 1),
  ]));
  // Only an index built with artworks counts as up to date for them.
  const hasArtworks = index.cards.some(([, , , , cardPrints]) => cardPrints.some((print) => print.length > 4));

  // The new index is written to staging tables outside any transaction, then swapped in with one
  // short atomic statement batch. A long transaction on the shared connection would hide the index
  // from searches meanwhile, and its rollback on failure would also undo cards saved by the user.
  await db.execAsync(`DROP TABLE IF EXISTS ygo_cards_next; DROP TABLE IF EXISTS ygo_prints_next;
    ${CARDS_TABLE('ygo_cards_next')} ${PRINTS_TABLE('ygo_prints_next')}`);
  try {
    await insertChunks(db, 'ygo_cards_next', ['id', 'name_en', 'name_it', 'type_line', 'search'], cards);
    await insertChunks(db, 'ygo_prints_next', ['card_id', 'set_number', 'set_name', 'rarity', 'language', 'released', 'art'], prints);
    await db.execAsync(`
      SAVEPOINT ygo_swap;
      DROP TABLE ygo_cards;
      DROP TABLE ygo_prints;
      ALTER TABLE ygo_cards_next RENAME TO ygo_cards;
      ALTER TABLE ygo_prints_next RENAME TO ygo_prints;
      CREATE INDEX IF NOT EXISTS ygo_prints_card ON ygo_prints(card_id);
      CREATE INDEX IF NOT EXISTS ygo_prints_number ON ygo_prints(set_number);
      INSERT OR REPLACE INTO ygo_meta (key, value) VALUES ('downloadedAt', '${Date.now()}');
      INSERT OR REPLACE INTO ygo_meta (key, value) VALUES ('generatedAt', '${String(index.generatedAt).replace(/'/g, '')}');
      ${hasArtworks ? "INSERT OR REPLACE INTO ygo_meta (key, value) VALUES ('artworks', '1');" : ''}
      RELEASE ygo_swap;
    `);
    scannerLists = null;
  } catch (error) {
    // Only the swap is undone: a backup being restored on the same connection goes on.
    await db.execAsync('ROLLBACK TO ygo_swap; RELEASE ygo_swap;').catch(() => undefined);
    await db.execAsync('DROP TABLE IF EXISTS ygo_cards_next; DROP TABLE IF EXISTS ygo_prints_next;').catch(() => undefined);
    throw error;
  }
}

const ARTWORK_RETRY = 24 * 60 * 60 * 1000;
let refreshPromise: Promise<void> | null = null;

function refresh(db: SQLiteDatabase) {
  refreshPromise ??= downloadIndex(db).finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

/**
 * Makes sure a local index exists. Returns false when none is available (offline on first use or
 * index URL unreachable) so the caller can fall back to the live API. A stale index is refreshed in
 * the background and keeps serving searches meanwhile.
 */
export async function ensureYugiohIndex(db: SQLiteDatabase): Promise<boolean> {
  const downloadedAt = Number(await readMeta(db, 'downloadedAt'));
  if (downloadedAt) {
    // Stale, or saved before artworks were tracked (then checked again at most once a day).
    const missingArtworks = !(await readMeta(db, 'artworks')) && Date.now() - downloadedAt > ARTWORK_RETRY;
    if (missingArtworks || Date.now() - downloadedAt > YGO_INDEX_MAX_AGE) {
      refresh(db).catch((error) => console.warn('Yu-Gi-Oh! index refresh failed', error));
    }
    return true;
  }
  try {
    await refresh(db);
    return true;
  } catch (error) {
    console.warn('Yu-Gi-Oh! index unavailable, using live search', error);
    return false;
  }
}

export async function searchYugiohIndex(db: SQLiteDatabase, query: string, limit = MAX_RESULTS): Promise<YugiohIndexCard[]> {
  const q = normalizeText(query).replace(/[%_]/g, '');
  const words = searchWords(q);
  if (!words.length) return [];
  const rows = await db.getAllAsync<{ id: string; name_en: string; name_it: string | null; type_line: string | null }>(
    `SELECT id, name_en, name_it, type_line FROM ygo_cards
     WHERE ${words.map(() => 'search LIKE ?').join(' AND ')}
     ORDER BY CASE WHEN search LIKE ? OR search LIKE ? THEN 0 ELSE 1 END, length(name_en)
     LIMIT ?`,
    ...words.map((word) => `%${word}%`),
    `${q}%`,
    `%\n${q}%`,
    limit,
  );
  return rows.map((row) => ({ id: row.id, nameEn: row.name_en, nameIt: row.name_it, typeLine: row.type_line }));
}

export async function getYugiohIndexPrints(db: SQLiteDatabase, cardId: string): Promise<YugiohIndexPrint[]> {
  const rows = await db.getAllAsync<{ set_number: string; set_name: string; rarity: string | null; language: string; released: string | null; art: number | null }>(
    `SELECT set_number, set_name, rarity, language, released, art FROM ygo_prints
     WHERE card_id = ? ORDER BY released DESC, language DESC, set_number, art, rowid DESC`,
    cardId,
  );
  return rows.map((row) => ({
    setNumber: row.set_number,
    setName: row.set_name,
    rarity: row.rarity ?? '',
    language: row.language === 'it' ? 'it' : 'en',
    released: row.released ?? '',
    art: row.art ?? 1,
  }));
}

export async function getYugiohIndexStatus(db: SQLiteDatabase): Promise<{ cards: number; generatedAt: string | null; downloadedAt: number | null }> {
  const count = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM ygo_cards');
  const downloadedAt = Number(await readMeta(db, 'downloadedAt')) || null;
  return { cards: count?.n ?? 0, generatedAt: await readMeta(db, 'generatedAt'), downloadedAt };
}

/** Forces a fresh download (from the settings screen). */
export function refreshYugiohIndex(db: SQLiteDatabase) {
  return refresh(db);
}

/** Ids of the cards with exactly this name, in Italian or English, whatever the punctuation. */
export async function findYugiohIdsByName(db: SQLiteDatabase, name: string): Promise<string[]> {
  const key = nameKey(name);
  return key.length >= 3 ? (await loadScannerLists(db)).idsByName.get(key) ?? [] : [];
}

export async function getYugiohIndexCard(db: SQLiteDatabase, id: string): Promise<YugiohIndexCard | null> {
  const row = await db.getFirstAsync<{ id: string; name_en: string; name_it: string | null; type_line: string | null }>(
    'SELECT id, name_en, name_it, type_line FROM ygo_cards WHERE id = ?', id,
  );
  return row ? { id: row.id, nameEn: row.name_en, nameIt: row.name_it, typeLine: row.type_line } : null;
}

/** `variants` counts the rarities and artworks sharing the number: the code does not tell them apart. */
export type YugiohCodeMatch = { card: CatalogCard; cardId: string; variants: number };

/**
 * Finds the printing behind a set number read by the scanner, OCR mistakes allowed.
 * With `ids` (cards whose name was read) only their printing in that set counts, whatever the number:
 * a digit read wrong would otherwise give another card of the same set.
 */
export async function findYugiohPrintByCode(db: SQLiteDatabase, code: YugiohCode, ids: string[] = []): Promise<YugiohCodeMatch | null> {
  const lists = await loadScannerLists(db);
  const set = matchYugiohSet(code.set, lists.sets, lists.setsByLook);
  if (!set) return null;
  let setNumber: string | undefined;
  if (ids.length) {
    const own = await db.getAllAsync<{ set_number: string }>(
      `SELECT DISTINCT set_number FROM ygo_prints WHERE card_id IN (${ids.map(() => '?').join(', ')}) AND set_number >= ? AND set_number < ?`,
      ...ids, `${set}-`, `${set}.`,
    );
    const tails = own.map((row) => row.set_number.slice(set.length + 1));
    // The number as read; else the Italian one if there is just one (the name already says the card).
    const italian = tails.filter((tail) => tail.startsWith('IT'));
    const tail = matchYugiohTail(code, tails) ?? (italian.length === 1 ? italian[0] : tails.length === 1 ? tails[0] : null);
    if (tail) setNumber = `${set}-${tail}`;
  } else {
    let tails = lists.tails.get(set);
    if (!tails) {
      // "." comes right after "-": a range uses the index on set_number, LIKE does not.
      const rows = await db.getAllAsync<{ set_number: string }>('SELECT DISTINCT set_number FROM ygo_prints WHERE set_number >= ? AND set_number < ?', `${set}-`, `${set}.`);
      tails = rows.map((row) => row.set_number.slice(set.length + 1));
      lists.tails.set(set, tails);
    }
    const tail = matchYugiohTail(code, tails);
    if (tail) setNumber = `${set}-${tail}`;
  }
  if (!setNumber) return null;
  const rows = await db.getAllAsync<{ id: string; name_en: string; name_it: string | null; type_line: string | null; set_number: string; set_name: string; rarity: string | null; language: string; released: string | null; art: number | null }>(
    `SELECT c.id, c.name_en, c.name_it, c.type_line, p.set_number, p.set_name, p.rarity, p.language, p.released, p.art
     FROM ygo_prints p JOIN ygo_cards c ON c.id = p.card_id
     WHERE p.set_number = ?
     ORDER BY p.language = 'it' DESC, p.art, p.rowid DESC`,
    setNumber,
  );
  // The index lists the rarest version first: until the user chooses, the plainest one is assumed.
  const mine = ids.length ? rows.filter((row) => ids.includes(row.id)) : rows;
  const row = mine[0];
  if (!row) return null;
  const images = /^\d+$/.test(row.id)
    ? { imageUrl: `https://images.ygoprodeck.com/images/cards/${row.id}.jpg`, thumbnailUrl: `https://images.ygoprodeck.com/images/cards_small/${row.id}.jpg` }
    : {};
  return {
    cardId: row.id,
    variants: new Set(mine.filter((item) => item.id === row.id).map((item) => `${item.rarity ?? ''}:${item.art ?? 1}`)).size,
    card: {
      game: 'yugioh',
      externalId: `${row.id}:${row.set_number}:${row.rarity ?? ''}${(row.art ?? 1) > 1 ? `:a${row.art}` : ''}`,
      name: row.language === 'it' ? row.name_it ?? row.name_en : row.name_en,
      nameEn: row.name_en,
      nameIt: row.name_it ?? undefined,
      language: row.language === 'it' ? 'it' : 'en',
      typeLine: row.type_line ?? undefined,
      setName: row.set_name,
      collectorNumber: row.set_number,
      rarity: row.rarity ?? undefined,
      ...images,
    },
  };
}
