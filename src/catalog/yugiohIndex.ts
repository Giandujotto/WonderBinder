import type { SQLiteDatabase } from 'expo-sqlite';
import { normalizeText } from './cache';
import { YGO_INDEX_MAX_AGE, YGO_INDEX_URL } from './config';

/** Compact index format produced by scripts/build-yugioh-index.mjs. */
type IndexFile = {
  version: number;
  generatedAt: string;
  sets: [name: string, date: string][];
  rarities: string[];
  cards: [id: string, en: string, it: string | null, type: string | null, prints: [number: string, set: number, rarity: number, italian: 0 | 1][]][];
};

export type YugiohIndexCard = { id: string; nameEn: string; nameIt: string | null; typeLine: string | null };
export type YugiohIndexPrint = { setNumber: string; setName: string; rarity: string; language: 'it' | 'en'; released: string };

export async function initializeYugiohIndexTables(db: SQLiteDatabase) {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS ygo_cards (
      id TEXT PRIMARY KEY NOT NULL,
      name_en TEXT NOT NULL,
      name_it TEXT,
      type_line TEXT,
      search TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ygo_prints (
      card_id TEXT NOT NULL,
      set_number TEXT NOT NULL,
      set_name TEXT NOT NULL,
      rarity TEXT,
      language TEXT NOT NULL,
      released TEXT
    );
    CREATE INDEX IF NOT EXISTS ygo_prints_card ON ygo_prints(card_id);
    CREATE TABLE IF NOT EXISTS ygo_meta (key TEXT PRIMARY KEY NOT NULL, value TEXT);
  `);
}

async function readMeta(db: SQLiteDatabase, key: string) {
  const row = await db.getFirstAsync<{ value: string | null }>('SELECT value FROM ygo_meta WHERE key = ?', key);
  return row?.value ?? null;
}

async function insertChunks(db: SQLiteDatabase, table: string, columns: string[], rows: (string | null)[][]) {
  const perStatement = Math.floor(900 / columns.length);
  const placeholder = `(${columns.map(() => '?').join(', ')})`;
  for (let start = 0; start < rows.length; start += perStatement) {
    const chunk = rows.slice(start, start + perStatement);
    await db.runAsync(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${chunk.map(() => placeholder).join(', ')}`,
      chunk.flat(),
    );
  }
}

async function downloadIndex(db: SQLiteDatabase) {
  const response = await fetch(YGO_INDEX_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Indice Yu-Gi-Oh! non scaricabile (${response.status}).`);
  const index = (await response.json()) as IndexFile;
  if (index.version !== 1 || !Array.isArray(index.cards)) throw new Error('Formato indice Yu-Gi-Oh! non riconosciuto.');

  const cards = index.cards.map(([id, en, it, type]) => [id, en, it, type, `${normalizeText(en)}\n${normalizeText(it)}`]);
  const prints = index.cards.flatMap(([id, , , , cardPrints]) => cardPrints.map(([number, set, rarity, italian]) => [
    id,
    number,
    index.sets[set]?.[0] ?? '',
    index.rarities[rarity] || null,
    italian ? 'it' : 'en',
    index.sets[set]?.[1] || null,
  ]));

  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM ygo_cards; DELETE FROM ygo_prints;');
    await insertChunks(db, 'ygo_cards', ['id', 'name_en', 'name_it', 'type_line', 'search'], cards);
    await insertChunks(db, 'ygo_prints', ['card_id', 'set_number', 'set_name', 'rarity', 'language', 'released'], prints);
    await db.runAsync('INSERT OR REPLACE INTO ygo_meta (key, value) VALUES (?, ?)', 'downloadedAt', String(Date.now()));
    await db.runAsync('INSERT OR REPLACE INTO ygo_meta (key, value) VALUES (?, ?)', 'generatedAt', index.generatedAt);
  });
}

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
    if (Date.now() - downloadedAt > YGO_INDEX_MAX_AGE) {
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

export async function searchYugiohIndex(db: SQLiteDatabase, query: string, limit = 20): Promise<YugiohIndexCard[]> {
  const q = normalizeText(query).replace(/[%_]/g, '');
  if (!q) return [];
  const rows = await db.getAllAsync<{ id: string; name_en: string; name_it: string | null; type_line: string | null }>(
    `SELECT id, name_en, name_it, type_line FROM ygo_cards
     WHERE search LIKE ?
     ORDER BY CASE WHEN search LIKE ? OR search LIKE ? THEN 0 ELSE 1 END, length(name_en)
     LIMIT ?`,
    `%${q}%`,
    `${q}%`,
    `%\n${q}%`,
    limit,
  );
  return rows.map((row) => ({ id: row.id, nameEn: row.name_en, nameIt: row.name_it, typeLine: row.type_line }));
}

export async function getYugiohIndexPrints(db: SQLiteDatabase, cardId: string): Promise<YugiohIndexPrint[]> {
  const rows = await db.getAllAsync<{ set_number: string; set_name: string; rarity: string | null; language: string; released: string | null }>(
    `SELECT set_number, set_name, rarity, language, released FROM ygo_prints
     WHERE card_id = ? ORDER BY released DESC, language DESC, set_number`,
    cardId,
  );
  return rows.map((row) => ({
    setNumber: row.set_number,
    setName: row.set_name,
    rarity: row.rarity ?? '',
    language: row.language === 'it' ? 'it' : 'en',
    released: row.released ?? '',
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
