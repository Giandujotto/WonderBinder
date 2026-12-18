import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';
import { Platform } from 'react-native';
import Storage from 'expo-sqlite/kv-store';

const API_ROOT = 'https://api.scryfall.com';

type ScryfallCard = {
  id: string;
  name: string;
  printed_name?: string;
  printed_type_line?: string;
  set_name?: string;
  set_id?: string;
  set?: string;
  released_at?: string;
  collector_number?: string;
  prints_search_uri?: string;
  image_uris?: { normal?: string; small?: string };
  card_faces?: Array<{ image_uris?: { normal?: string; small?: string } }>;
  rarity?: string;
  color_identity?: string[];
  type_line?: string;
  finishes?: string[];
  frame_effects?: string[];
  promo_types?: string[];
  prices?: { eur?: string | null; eur_foil?: string | null; usd?: string | null; usd_foil?: string | null };
};

const CACHE_DURATION = 24 * 60 * 60 * 1000;
const searchCache = new Map<string, { expiresAt: number; cards: CatalogCard[] }>();
const printingCache = new Map<string, { expiresAt: number; cards: CatalogPrinting[] }>();

function mapScryfallCard(card: ScryfallCard): CatalogCard {
  const image = card.image_uris ?? card.card_faces?.[0]?.image_uris;
  const finishLabel = [...(card.frame_effects ?? []), ...(card.promo_types ?? []), ...(card.finishes ?? [])]
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(' · ');
  return {
    game: 'magic',
    externalId: card.id,
    name: card.printed_name ?? card.name,
    setName: card.set_name,
    setId: card.set_id,
    setCode: card.set,
    setReleasedAt: card.released_at,
    collectorNumber: card.collector_number,
    imageUrl: image?.normal ?? image?.small,
    rarity: card.rarity,
    colors: card.color_identity,
    typeLine: card.printed_type_line ?? card.type_line,
    printsSearchUrl: card.prints_search_uri,
    finishLabel: finishLabel || undefined,
    prices: {
      eur: card.prices?.eur == null ? null : Number(card.prices.eur),
      eurFoil: card.prices?.eur_foil == null ? null : Number(card.prices.eur_foil),
      usd: card.prices?.usd == null ? null : Number(card.prices.usd),
      usdFoil: card.prices?.usd_foil == null ? null : Number(card.prices.usd_foil),
    },
  };
}

async function requestJson(url: string, signal?: AbortSignal) {
  const headers: Record<string, string> = { Accept: 'application/json' };
  // Browsers manage User-Agent themselves; native clients should identify the app.
  if (Platform.OS !== 'web') headers['User-Agent'] = 'WonderBinder/0.1.0 (mobile card collection app)';
  const response = await fetch(url, { headers, signal });
  if (!response.ok) {
    if (response.status === 404) return null;
    throw new Error(`Scryfall request failed (${response.status})`);
  }
  return response.json();
}

async function readPersistentCache(key: string) {
  try {
    const stored = await Storage.getItem(`scryfall-search:${key}`);
    if (!stored) return null;
    const cached = JSON.parse(stored) as { expiresAt: number; cards: CatalogCard[] };
    if (cached.expiresAt > Date.now() && Array.isArray(cached.cards)) return cached;
  } catch {
    // A stale or unavailable cache must not prevent a fresh catalog request.
  }
  return null;
}

/** Public Magic catalog adapter with a per-session 24-hour query cache. */
export const scryfallProvider: CardCatalogProvider = {
  game: 'magic',
  async search(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return [];
    const cacheKey = `it:${trimmedQuery.toLocaleLowerCase()}`;
    const cached = searchCache.get(cacheKey) ?? await readPersistentCache(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.cards;

    const payload = await requestJson(
      `${API_ROOT}/cards/search?q=${encodeURIComponent(`lang:it ${trimmedQuery}`)}&unique=cards`,
      signal,
    ) as { data?: ScryfallCard[] } | null;
    let cards = (payload?.data ?? []).map(mapScryfallCard);
    if (!cards.length) {
      const fallback = await requestJson(
        `${API_ROOT}/cards/search?q=${encodeURIComponent(trimmedQuery)}&unique=cards`,
        signal,
      ) as { data?: ScryfallCard[] } | null;
      cards = (fallback?.data ?? []).map(mapScryfallCard);
    }
    const cacheEntry = { expiresAt: Date.now() + CACHE_DURATION, cards };
    searchCache.set(cacheKey, cacheEntry);
    try {
      await Storage.setItem(`scryfall-search:${cacheKey}`, JSON.stringify(cacheEntry));
    } catch {
      // The app still uses the just-fetched cards if device storage is unavailable.
    }
    return cards;
  },
  async getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]> {
    if (!card.printsSearchUrl) return [card];
    const cacheKey = `it:${card.printsSearchUrl}`;
    const cached = printingCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.cards;

    try {
      const stored = await Storage.getItem(`scryfall-printings:${encodeURIComponent(cacheKey)}`);
      if (stored) {
        const persistent = JSON.parse(stored) as { expiresAt: number; cards: CatalogPrinting[] };
        if (persistent.expiresAt > Date.now() && Array.isArray(persistent.cards)) {
          printingCache.set(cacheKey, persistent);
          return persistent.cards;
        }
      }
    } catch {
      // An unavailable or malformed cache must not prevent a fresh request.
    }

    const printings: CatalogPrinting[] = [];
    const italianPrintingsUrl = new URL(card.printsSearchUrl);
    const existingQuery = italianPrintingsUrl.searchParams.get('q');
    italianPrintingsUrl.searchParams.set('q', `${existingQuery ?? ''} lang:it`.trim());
    let pageUrl: string | undefined = italianPrintingsUrl.toString();
    while (pageUrl) {
      const payload = await requestJson(pageUrl, signal) as {
        data?: ScryfallCard[];
        has_more?: boolean;
        next_page?: string;
      } | null;
      printings.push(...(payload?.data ?? []).map(mapScryfallCard));
      pageUrl = payload?.has_more ? payload.next_page : undefined;
      if (pageUrl) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const resolvedPrintings = printings.length ? printings : [card];
    const cacheEntry = { expiresAt: Date.now() + CACHE_DURATION, cards: resolvedPrintings };
    printingCache.set(cacheKey, cacheEntry);
    try {
      await Storage.setItem(`scryfall-printings:${encodeURIComponent(cacheKey)}`, JSON.stringify(cacheEntry));
    } catch {
      // The in-memory result remains available for this session.
    }
    return resolvedPrintings;
  },
};
