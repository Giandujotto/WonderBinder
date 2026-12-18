import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';
import Storage from 'expo-sqlite/kv-store';

const API_ROOT = 'https://db.ygoprodeck.com/api/v7';
const CACHE_DURATION = 24 * 60 * 60 * 1000;
const searchCache = new Map<string, { expiresAt: number; cards: CatalogCard[] }>();
const printingCache = new Map<string, { expiresAt: number; cards: CatalogPrinting[] }>();

type YgoProDeckCard = {
  id: number;
  name: string;
  type?: string;
  race?: string;
  card_images?: Array<{ image_url?: string; image_url_small?: string }>;
  card_sets?: Array<{
    set_name?: string;
    set_code?: string;
    set_rarity?: string;
    set_rarity_code?: string;
  }>;
};

type YgoProDeckResponse = { data?: YgoProDeckCard[]; error?: string };

function mapCard(card: YgoProDeckCard): CatalogCard {
  const firstImage = card.card_images?.[0];
  return {
    game: 'yugioh',
    externalId: String(card.id),
    name: card.name,
    typeLine: [card.type, card.race].filter(Boolean).join(' · ') || undefined,
    imageUrl: firstImage?.image_url ?? firstImage?.image_url_small,
  };
}

async function requestJson(url: string, signal?: AbortSignal): Promise<YgoProDeckResponse> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  if (response.status === 400 || response.status === 404) return { data: [] };
  if (!response.ok) throw new Error(`YGOPRODeck request failed (${response.status})`);
  return response.json() as Promise<YgoProDeckResponse>;
}

async function readCache<T>(key: string) {
  try {
    const stored = await Storage.getItem(key);
    if (!stored) return null;
    const cached = JSON.parse(stored) as { expiresAt: number; cards: T[] };
    if (cached.expiresAt > Date.now() && Array.isArray(cached.cards)) return cached;
  } catch {
    // An unavailable or malformed cache must not prevent a fresh request.
  }
  return null;
}

export const yugiohProvider: CardCatalogProvider = {
  game: 'yugioh',
  async search(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
    const trimmedQuery = query.trim();
    if (trimmedQuery.length < 2) return [];
    const cacheKey = `it:${trimmedQuery.toLocaleLowerCase()}`;
    const cached = searchCache.get(cacheKey) ?? await readCache<CatalogCard>(`ygoprodeck-search:${cacheKey}`);
    if (cached && cached.expiresAt > Date.now()) {
      searchCache.set(cacheKey, cached);
      return cached.cards;
    }

    const payload = await requestJson(
      `${API_ROOT}/cardinfo.php?fname=${encodeURIComponent(trimmedQuery)}&language=it&num=12&offset=0`,
      signal,
    );
    const cards = (payload.data ?? []).map(mapCard);
    const cacheEntry = { expiresAt: Date.now() + CACHE_DURATION, cards };
    searchCache.set(cacheKey, cacheEntry);
    try {
      await Storage.setItem(`ygoprodeck-search:${cacheKey}`, JSON.stringify(cacheEntry));
    } catch {
      // The in-memory result remains available for this session.
    }
    return cards;
  },
  async getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]> {
    const printingCacheKey = `it:${card.externalId}`;
    const cached = printingCache.get(printingCacheKey) ?? await readCache<CatalogPrinting>(`ygoprodeck-printings:${printingCacheKey}`);
    if (cached && cached.expiresAt > Date.now()) {
      printingCache.set(printingCacheKey, cached);
      return cached.cards;
    }

    const payload = await requestJson(`${API_ROOT}/cardinfo.php?id=${encodeURIComponent(card.externalId)}&language=it`, signal);
    const sourceCard = payload.data?.[0];
    if (!sourceCard) return [card];

    const images = sourceCard.card_images ?? [];
    const sets = sourceCard.card_sets ?? [];
    const printings: CatalogPrinting[] = sets.map((set, index) => {
      const setCode = set.set_code ?? '';
      const match = setCode.match(/(?:^|[-_])([A-Z]{2}\d{1,4})$/i);
      return {
        game: 'yugioh',
        externalId: `${card.externalId}:${index}:${setCode}`,
        name: sourceCard.name,
        typeLine: [sourceCard.type, sourceCard.race].filter(Boolean).join(' · ') || undefined,
        setId: set.set_name,
        setName: set.set_name,
        setCode,
        collectorNumber: match?.[1] ?? setCode,
        collectorNumberLabel: setCode || undefined,
        imageUrl: images[0]?.image_url ?? images[0]?.image_url_small ?? card.imageUrl,
        finishLabel: [set.set_rarity, set.set_rarity_code].filter(Boolean).join(' · ') || undefined,
        rarity: set.set_rarity,
      };
    });
    const resolvedPrintings = printings.length ? printings : [{ ...card, externalId: `${card.externalId}:default` }];
    const cacheEntry = { expiresAt: Date.now() + CACHE_DURATION, cards: resolvedPrintings };
    printingCache.set(printingCacheKey, cacheEntry);
    try {
      await Storage.setItem(`ygoprodeck-printings:${printingCacheKey}`, JSON.stringify(cacheEntry));
    } catch {
      // The in-memory result remains available for this session.
    }
    return resolvedPrintings;
  },
};