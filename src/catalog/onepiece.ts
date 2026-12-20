import Storage from 'expo-sqlite/kv-store';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

const API_ROOT = 'https://optcgapi.com/api';
const CACHE_DURATION = 24 * 60 * 60 * 1000;
const REQUEST_GAP = 180;

type OptcgSet = { set_name: string; set_id: string };

type OptcgApiCard = {
  card_name: string;
  set_name?: string;
  set_id?: string;
  card_set_id?: string;
  rarity?: string;
  card_color?: string;
  card_type?: string;
  sub_types?: string;
  card_image_id?: string;
  card_image?: string;
  market_price?: number | null;
};

type CacheEntry<T> = { expiresAt: number; data: T };

const searchCache = new Map<string, CacheEntry<CatalogCard[]>>();
const printingCache = new Map<string, CacheEntry<CatalogPrinting[]>>();
const setCardCache = new Map<string, CacheEntry<OptcgApiCard[]>>();
let catalogPromise: Promise<OptcgApiCard[]> | undefined;
let lastRequestAt = 0;

async function requestJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`OPTCG API request failed (${response.status})`);
  return response.json() as Promise<T>;
}

async function waitForRequestSlot() {
  const delay = Math.max(0, REQUEST_GAP - (Date.now() - lastRequestAt));
  if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
  lastRequestAt = Date.now();
}

async function readPersistentCache<T>(key: string): Promise<CacheEntry<T> | null> {
  try {
    const stored = await Storage.getItem(key);
    if (!stored) return null;
    const cached = JSON.parse(stored) as CacheEntry<T>;
    if (cached.expiresAt > Date.now()) return cached;
  } catch {
    // A stale or unavailable cache must not prevent a fresh catalog request.
  }
  return null;
}

async function writePersistentCache<T>(key: string, entry: CacheEntry<T>) {
  try {
    await Storage.setItem(key, JSON.stringify(entry));
  } catch {
    // The in-memory result remains available if device storage is unavailable.
  }
}

async function getSets(): Promise<OptcgSet[]> {
  const cached = await readPersistentCache<OptcgSet[]>('optcgapi:sets');
  if (cached && Array.isArray(cached.data)) return cached.data;
  await waitForRequestSlot();
  const sets = await requestJson<OptcgSet[]>(`${API_ROOT}/allSets/`);
  await writePersistentCache('optcgapi:sets', { expiresAt: Date.now() + CACHE_DURATION, data: sets });
  return sets;
}

async function getCardsForSet(set: OptcgSet): Promise<OptcgApiCard[]> {
  const cached = setCardCache.get(set.set_id) ?? await readPersistentCache<OptcgApiCard[]>(`optcgapi:set:${set.set_id}`);
  if (cached && Array.isArray(cached.data)) {
    setCardCache.set(set.set_id, cached);
    return cached.data;
  }

  await waitForRequestSlot();
  const cards = await requestJson<OptcgApiCard[]>(`${API_ROOT}/sets/${encodeURIComponent(set.set_id)}/`);
  const entry = { expiresAt: Date.now() + CACHE_DURATION, data: cards };
  setCardCache.set(set.set_id, entry);
  await writePersistentCache(`optcgapi:set:${set.set_id}`, entry);
  return cards;
}

async function loadCatalog(): Promise<OptcgApiCard[]> {
  if (!catalogPromise) {
    catalogPromise = (async () => {
      const sets = await getSets();
      const cards: OptcgApiCard[] = [];
      for (const set of sets) cards.push(...await getCardsForSet(set));
      return cards;
    })().catch((error: unknown) => {
      catalogPromise = undefined;
      throw error;
    });
  }
  return catalogPromise;
}

function mapCard(card: OptcgApiCard): CatalogCard {
  const collectorNumber = card.card_set_id ?? '';
  const externalId = card.card_image_id ?? collectorNumber;
  return {
    game: 'onepiece',
    externalId,
    name: card.card_name,
    nameEn: card.card_name,
    language: 'en',
    setName: card.set_name,
    setId: card.set_id,
    setCode: card.set_id,
    collectorNumber,
    collectorNumberLabel: collectorNumber || undefined,
    imageUrl: card.card_image,
    thumbnailUrl: card.card_image,
    rarity: card.rarity,
    colors: card.card_color ? card.card_color.split(/[\s/]+/).filter(Boolean) : undefined,
    typeLine: [card.card_type, card.sub_types].filter(Boolean).join(' · ') || undefined,
    printsSearchUrl: collectorNumber ? `${API_ROOT}/sets/card/${encodeURIComponent(collectorNumber)}/` : undefined,
  };
}

/** One Piece via OPTCG API. Cards are printed in English (no Italian edition exists). */
export const onepieceProvider: CardCatalogProvider = {
  game: 'onepiece',
  source: 'optcgapi',
  label: 'OPTCG API',
  searchHint: 'Nome inglese o codice, es. Luffy o OP01-024',
  async search(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
    const trimmedQuery = query.trim();
    if (trimmedQuery.length < 2) return [];
    const cacheKey = trimmedQuery.toLocaleLowerCase();
    const cached = searchCache.get(cacheKey) ?? await readPersistentCache<CatalogCard[]>(`optcgapi:search:${cacheKey}`);
    if (cached && Array.isArray(cached.data)) {
      searchCache.set(cacheKey, cached);
      return cached.data;
    }

    const apiCards = await loadCatalog();
    if (signal?.aborted) return [];
    const normalizedQuery = trimmedQuery.toLocaleLowerCase();
    const matches = apiCards
      .filter((card) => card.card_name.toLocaleLowerCase().includes(normalizedQuery) || card.card_set_id?.toLocaleLowerCase().includes(normalizedQuery))
      .sort((left, right) => {
        const leftName = left.card_name.toLocaleLowerCase();
        const rightName = right.card_name.toLocaleLowerCase();
        return Number(!leftName.startsWith(normalizedQuery)) - Number(!rightName.startsWith(normalizedQuery));
      })
      .map(mapCard);
    const entry = { expiresAt: Date.now() + CACHE_DURATION, data: matches };
    searchCache.set(cacheKey, entry);
    await writePersistentCache(`optcgapi:search:${cacheKey}`, entry);
    return matches;
  },
  async getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]> {
    // A card reopened from the binder has no prints URL: rebuild it from the card code.
    const printsUrl = card.printsSearchUrl
      ?? (card.collectorNumber ? `${API_ROOT}/sets/card/${encodeURIComponent(card.collectorNumber)}/` : undefined);
    if (!printsUrl) return [card];
    const cacheKey = printsUrl;
    const cached = printingCache.get(cacheKey) ?? await readPersistentCache<CatalogPrinting[]>(`optcgapi:printings:${encodeURIComponent(cacheKey)}`);
    if (cached && Array.isArray(cached.data)) {
      printingCache.set(cacheKey, cached);
      return cached.data;
    }

    await waitForRequestSlot();
    const printings = await requestJson<OptcgApiCard[]>(printsUrl);
    if (signal?.aborted) return [];
    const cards = printings.map(mapCard);
    const resolved = cards.length ? cards : [card];
    const entry = { expiresAt: Date.now() + CACHE_DURATION, data: resolved };
    printingCache.set(cacheKey, entry);
    await writePersistentCache(`optcgapi:printings:${encodeURIComponent(cacheKey)}`, entry);
    return resolved;
  },
};
