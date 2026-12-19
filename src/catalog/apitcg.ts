import { Platform } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import * as SecureStore from 'expo-secure-store';
import type { GameId } from '../db/cards';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

const API_ROOT = 'https://api.apitcg.com/api';
const API_KEY_STORAGE = 'apitcg_api_key';
const CACHE_DURATION = 24 * 60 * 60 * 1000;
const GAME_SLUGS: Record<GameId, string> = {
  magic: 'magic',
  pokemon: 'pokemon',
  yugioh: 'yugioh',
  onepiece: 'one-piece',
};

type ApiTcgProduct = {
  _id: number;
  type: string;
  name: string;
  code?: string;
  cardNumber?: string;
  set?: { _id?: string; name?: string; code?: string; release_date?: string } | null;
  images?: Array<{ small?: string; medium?: string; large?: string }>;
  attributes?: Record<string, string>;
  alias?: Record<string, string>;
  markets?: { tcgplayer?: { printing?: string } };
};

type CachedCards<T> = { expiresAt: number; cards: T[] };

const searchCache = new Map<string, CachedCards<CatalogCard>>();
const printingCache = new Map<string, CachedCards<CatalogPrinting>>();

export async function getApiTcgKey(): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(API_KEY_STORAGE) ?? null;
  return SecureStore.getItemAsync(API_KEY_STORAGE);
}

export async function saveApiTcgKey(key: string): Promise<void> {
  const cleanKey = key.trim();
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(API_KEY_STORAGE, cleanKey);
    return;
  }
  await SecureStore.setItemAsync(API_KEY_STORAGE, cleanKey);
}

export async function deleteApiTcgKey(): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(API_KEY_STORAGE);
    return;
  }
  await SecureStore.deleteItemAsync(API_KEY_STORAGE);
}

export async function verifyApiTcgKey(key: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const cleanKey = key.trim();
  if (!cleanKey) return { ok: false, message: 'Inserisci la API key.' };
  try {
    const response = await fetch(`${API_ROOT}/tcgs`, { headers: { 'x-api-key': cleanKey } });
    if (response.ok) return { ok: true };
    if (response.status === 401) return { ok: false, message: 'API key non valida o revocata.' };
    if (response.status === 429) return { ok: false, message: 'Limite richieste raggiunto o temporaneamente superato.' };
    return { ok: false, message: `API TCG ha risposto con errore ${response.status}.` };
  } catch {
    return { ok: false, message: 'Impossibile contattare API TCG.' };
  }
}

function normalize(value: string | undefined): string {
  return (value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

function readLocalizedName(product: ApiTcgProduct, game: GameId): string {
  const preferred = game === 'magic' || game === 'pokemon' || game === 'yugioh'
    ? product.alias?.it
    : undefined;
  return preferred ?? product.name;
}

function mapProduct(product: ApiTcgProduct, game: GameId): CatalogCard {
  const attributes = product.attributes ?? {};
  const set = product.set;
  const colors = game === 'magic'
    ? (attributes.Color ?? '').split(';').map((color) => ({
        White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G', Colorless: 'C',
      }[color.trim()] ?? color.trim())).filter(Boolean)
    : undefined;
  const image = product.images?.[0];

  return {
    game,
    externalId: String(product._id),
    name: readLocalizedName(product, game),
    setName: set?.name,
    setId: set?._id,
    setCode: set?.code,
    setReleasedAt: set?.release_date,
    collectorNumber: attributes.Number ?? attributes.number ?? product.cardNumber ?? product.code,
    collectorNumberLabel: product.code ?? attributes.Number ?? product.cardNumber,
    imageUrl: image?.large?.includes('/api/silhouettes/') ? undefined : image?.large ?? image?.medium ?? image?.small,
    rarity: attributes.Rarity ?? attributes.rarity,
    colors,
    typeLine: [attributes.CardType, attributes.Type, attributes.Attribute].filter(Boolean).join(' · ') || undefined,
    finishLabel: product.markets?.tcgplayer?.printing,
  };
}

async function requestProducts(game: GameId, query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
  const key = await getApiTcgKey();
  if (!key) throw new Error('Configura prima la API key di API TCG.');
  const params = new URLSearchParams({ tcg: GAME_SLUGS[game], type: 'card', name: query, limit: '100' });
  const response = await fetch(`${API_ROOT}/products?${params.toString()}`, {
    headers: { Accept: 'application/json', 'x-api-key': key },
    signal,
  });
  if (!response.ok) {
    if (response.status === 401) throw new Error('API key API TCG non valida o revocata.');
    if (response.status === 429) throw new Error('Limite richieste API TCG raggiunto.');
    throw new Error(`API TCG ha risposto con errore ${response.status}.`);
  }
  const payload = await response.json() as { data?: ApiTcgProduct[] };
  return (payload.data ?? []).filter((product) => product.type === 'card').map((product) => mapProduct(product, game));
}

async function readCache<T>(storageKey: string): Promise<CachedCards<T> | null> {
  try {
    const raw = await Storage.getItem(storageKey);
    if (!raw) return null;
    const cached = JSON.parse(raw) as CachedCards<T>;
    if (cached.expiresAt > Date.now() && Array.isArray(cached.cards)) return cached;
  } catch {
    // Ignore unavailable or malformed cache entries and fetch fresh data.
  }
  return null;
}

function providerFor(game: GameId): CardCatalogProvider {
  return {
    game,
    async search(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
      const trimmed = query.trim();
      if (trimmed.length < 2) return [];
      const cacheKey = `${game}:${normalize(trimmed)}`;
      const storageKey = `apitcg-search:${cacheKey}`;
      const cached = searchCache.get(cacheKey) ?? await readCache<CatalogCard>(storageKey);
      if (cached && cached.expiresAt > Date.now()) {
        searchCache.set(cacheKey, cached);
        return cached.cards;
      }

      const cards = await requestProducts(game, trimmed, signal);
      const cache = { expiresAt: Date.now() + CACHE_DURATION, cards };
      searchCache.set(cacheKey, cache);
      try {
        await Storage.setItem(storageKey, JSON.stringify(cache));
      } catch {
        // Keep the response usable for this session if persistent storage is unavailable.
      }
      return cards;
    },
    async getPrintings(card: CatalogCard, signal?: AbortSignal): Promise<CatalogPrinting[]> {
      const cacheKey = `${game}:${card.externalId}`;
      const storageKey = `apitcg-printings:${cacheKey}`;
      const cached = printingCache.get(cacheKey) ?? await readCache<CatalogPrinting>(storageKey);
      if (cached && cached.expiresAt > Date.now()) {
        printingCache.set(cacheKey, cached);
        return cached.cards;
      }

      const candidates = await requestProducts(game, card.name, signal);
      const cardNames = new Set([normalize(card.name)]);
      const printings = candidates.filter((candidate) => cardNames.has(normalize(candidate.name)));
      const cards = printings.length ? printings : [card];
      const cache = { expiresAt: Date.now() + CACHE_DURATION, cards };
      printingCache.set(cacheKey, cache);
      try {
        await Storage.setItem(storageKey, JSON.stringify(cache));
      } catch {
        // Keep the response usable for this session if persistent storage is unavailable.
      }
      return cards;
    },
  };
}

export const apiTcgProviders: Record<GameId, CardCatalogProvider> = {
  magic: providerFor('magic'),
  pokemon: providerFor('pokemon'),
  yugioh: providerFor('yugioh'),
  onepiece: providerFor('onepiece'),
};

