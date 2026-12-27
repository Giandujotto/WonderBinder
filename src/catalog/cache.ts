import Storage from 'expo-sqlite/kv-store';

const DAY = 24 * 60 * 60 * 1000;
type Entry<T> = { expiresAt: number; data: T };
const memory = new Map<string, Entry<unknown>>();

/**
 * Prices asked again by hand, before they expire: copies older than `maxAge` are read again, and stay
 * in use when that fails. Counts how many were asked and how many of those could not be read.
 */
export type Renewal = { maxAge: number; asked: number; failed: number };

/** A fresh cached value (memory first, then device storage), or undefined. */
export async function readCached<T>(key: string): Promise<Entry<T> | undefined> {
  const hit = memory.get(key) as Entry<T> | undefined;
  if (hit && hit.expiresAt > Date.now()) return hit;
  try {
    const stored = await Storage.getItem(`catalog:${key}`);
    if (stored) {
      const entry = JSON.parse(stored) as Entry<T>;
      if (entry.expiresAt > Date.now()) {
        memory.set(key, entry);
        return entry;
      }
    }
  } catch {
    // A stale or unreadable cache must never block a fresh request.
  }
  return undefined;
}

export async function writeCached<T>(key: string, data: T, ttl = DAY): Promise<void> {
  const entry = { expiresAt: Date.now() + ttl, data };
  memory.set(key, entry);
  try {
    await Storage.setItem(`catalog:${key}`, JSON.stringify(entry));
  } catch {
    // The in-memory copy still serves this session.
  }
}

/** Whether a copy stored for `ttl` is too old for a renewal asked by hand. */
const tooOld = (entry: Entry<unknown>, ttl: number, renewal?: Renewal) => renewal !== undefined && Date.now() - (entry.expiresAt - ttl) >= renewal.maxAge;

/**
 * Returns a cached value or loads and stores a fresh one.
 * Catalog responses change rarely, so a day keeps the app fast and polite to free APIs.
 */
export async function cached<T>(key: string, load: () => Promise<T>, ttl = DAY, renewal?: Renewal): Promise<T> {
  const hit = await readCached<T>(key);
  if (hit && !tooOld(hit, ttl, renewal)) return hit.data;
  if (renewal) renewal.asked++;
  let data: T;
  try {
    data = await load();
  } catch (error) {
    if (renewal) renewal.failed++;
    if (!hit) throw error;
    return hit.data;
  }
  await writeCached(key, data, ttl);
  return data;
}

/** Entries kept past their expiry: see cachedKeep. */
const KEEP = 'keep:';

/**
 * Like `cached`, for whole catalogs: when a fresh copy cannot be downloaded the old one is used, so
 * search and scanner keep working offline. With `background` an old copy is used at once and renewed
 * meanwhile, for catalogs that are slow to download.
 */
export async function cachedKeep<T>(key: string, load: () => Promise<T>, ttl = DAY, background = false): Promise<T> {
  const name = `${KEEP}${key}`;
  const hit = await readCached<T>(name);
  if (hit) return hit.data;
  const renew = async () => {
    const data = await load();
    await writeCached(name, data, ttl);
    return data;
  };
  /** The expired copy, used for an hour before trying again: not at every search. */
  const old = async (): Promise<{ data: T } | null> => {
    const stored = await Storage.getItem(`catalog:${name}`).catch(() => null);
    if (!stored) return null;
    const { data } = JSON.parse(stored) as Entry<T>;
    memory.set(name, { expiresAt: Date.now() + 60 * 60 * 1000, data });
    return { data };
  };
  if (background) {
    const stored = await old();
    if (stored) {
      void renew().catch(() => undefined);
      return stored.data;
    }
  }
  try {
    return await renew();
  } catch (error) {
    const stored = await old();
    if (!stored) throw error;
    return stored.data;
  }
}

/**
 * One cache entry per id: only the ids without a fresh entry are passed to `load` (in one bulk
 * request), so adding a card to a large collection does not reload the prices of all the others.
 * Ids that `load` does not return are stored as null, so they are not requested again until expiry.
 * When `load` fails the ids already known are still returned, without the others.
 */
export async function cachedEach<T>(
  prefix: string,
  ids: string[],
  load: (missing: string[]) => Promise<Record<string, T>>,
  ttl = DAY,
  renewal?: Renewal,
): Promise<Record<string, T | null>> {
  const result: Record<string, T | null> = {};
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const hit = await readCached<T | null>(`${prefix}:${id}`);
    if (hit) result[id] = hit.data;
    if (!hit || tooOld(hit, ttl, renewal)) missing.push(id);
  }
  if (missing.length) {
    if (renewal) renewal.asked += missing.length;
    let loaded: Record<string, T>;
    try {
      loaded = await load(missing);
    } catch (error) {
      if (renewal) renewal.failed += missing.length;
      if (!Object.keys(result).length) throw error;
      return result;
    }
    await Promise.all(missing.map((id) => {
      result[id] = loaded[id] ?? null;
      return writeCached(`${prefix}:${id}`, result[id], ttl);
    }));
  }
  return result;
}

/** Runs `run` on every item, at most `limit` at a time; one failure does not stop the others. */
export async function inBatches<T>(items: T[], limit: number, run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++];
      await run(item).catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Lower-case, accent-free form used to compare names typed in any language. */
export function normalizeText(value: string | undefined | null): string {
  return (value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();
}

/** Puts names that start with the query first, then shorter names. */
/** The words of a search, whatever the punctuation: "blue eyes" finds "Blue-Eyes", "monkey d luffy" "Monkey.D.Luffy". */
export const searchWords = (query: string) => normalizeText(query).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Results a search returns at most; the screen shows them a few at a time. */
export const MAX_RESULTS = 200;

export function rankByName<T extends { name: string; nameEn?: string }>(items: T[], query: string): T[] {
  const q = normalizeText(query);
  const score = (item: T) => {
    const names = [normalizeText(item.name), normalizeText(item.nameEn)];
    if (names.some((name) => name === q)) return 0;
    if (names.some((name) => name.startsWith(q))) return 1;
    return 2;
  };
  return [...items].sort((a, b) => score(a) - score(b) || a.name.length - b.name.length);
}

/**
 * Deletes expired catalog responses from device storage, so the cache does not grow forever.
 * Runs once per app start, in the background.
 */
export async function pruneCatalogCache(): Promise<number> {
  const keys = (await Storage.getAllKeys()).filter((key) => (key.startsWith('catalog:') && !key.startsWith(`catalog:${KEEP}`)) || key.startsWith('optcgapi:'));
  const now = Date.now();
  const expired: string[] = [];
  for (const key of keys) {
    try {
      const stored = await Storage.getItem(key);
      const entry = stored ? (JSON.parse(stored) as { expiresAt?: number }) : null;
      if (!entry || typeof entry.expiresAt !== 'number' || entry.expiresAt <= now) expired.push(key);
    } catch {
      expired.push(key);
    }
  }
  if (expired.length) await Storage.multiRemove(expired);
  return expired.length;
}
