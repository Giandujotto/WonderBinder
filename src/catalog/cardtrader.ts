import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { BinderCard } from '../db/cards';

const CARDTRADER_TOKEN_KEY = 'cardtrader_bearer_token';
const CARDTRADER_API_BASE = 'https://api.cardtrader.com/api/v2';

type ApiRecord = Record<string, unknown>;
type CardTraderCatalog = { games: ApiRecord[]; expansions: ApiRecord[] };

let catalogPromise: Promise<CardTraderCatalog> | null = null;
let catalogToken: string | null = null;

export async function getCardTraderToken(): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(CARDTRADER_TOKEN_KEY) ?? null;
  return SecureStore.getItemAsync(CARDTRADER_TOKEN_KEY);
}

export async function saveCardTraderToken(token: string): Promise<void> {
  const cleanToken = token.trim();
  if (Platform.OS === 'web') {
    globalThis.localStorage?.setItem(CARDTRADER_TOKEN_KEY, cleanToken);
    return;
  }
  await SecureStore.setItemAsync(CARDTRADER_TOKEN_KEY, cleanToken);
}

export async function deleteCardTraderToken(): Promise<void> {
  if (Platform.OS === 'web') {
    globalThis.localStorage?.removeItem(CARDTRADER_TOKEN_KEY);
    return;
  }
  await SecureStore.deleteItemAsync(CARDTRADER_TOKEN_KEY);
}

function responseItems(value: unknown): ApiRecord[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const record = value as ApiRecord;
  for (const key of ['expansions', 'blueprints', 'products', 'data', 'items']) {
    if (Array.isArray(record[key])) return record[key] as ApiRecord[];
  }
  return Object.values(record).flatMap((entry) => Array.isArray(entry) ? entry as ApiRecord[] : []);
}

function normalize(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

async function getCatalog(token: string): Promise<CardTraderCatalog> {
  if (!catalogPromise || catalogToken !== token) {
    catalogToken = token;
    const headers = { Authorization: `Bearer ${token}` };
    catalogPromise = Promise.all([
      fetch(`${CARDTRADER_API_BASE}/games`, { headers }),
      fetch(`${CARDTRADER_API_BASE}/expansions`, { headers }),
    ]).then(async ([gamesResponse, expansionsResponse]) => {
      if (!gamesResponse.ok || !expansionsResponse.ok) throw new Error('CardTrader catalog request failed');
      const [games, expansions] = await Promise.all([gamesResponse.json(), expansionsResponse.json()]);
      return { games: responseItems(games), expansions: responseItems(expansions) };
    }).catch((error) => {
      catalogPromise = null;
      throw error;
    });
  }
  return catalogPromise;
}

function gameMatches(gameId: string, gameName: unknown): boolean {
  const normalizedName = normalize(gameName);
  const aliases: Record<string, string[]> = {
    magic: ['magic', 'magicthegathering'],
    pokemon: ['pokemon'],
    yugioh: ['yugioh'],
    onepiece: ['onepiece'],
  };
  return (aliases[gameId] ?? []).some((alias) => normalizedName.includes(alias));
}

function blueprintMatches(blueprint: ApiRecord, card: BinderCard): boolean {
  return normalize(blueprint.name) === normalize(card.name);
}

function productPrice(product: ApiRecord): number | null {
  const price = product.price;
  if (price && typeof price === 'object') {
    const cents = Number((price as ApiRecord).cents);
    if (Number.isFinite(cents)) return cents / 100;
  }
  const cents = Number(product.price_cents);
  if (Number.isFinite(cents)) return cents / 100;
  const amount = Number(product.price);
  return Number.isFinite(amount) ? amount : null;
}

export async function getCardTraderMinimumPrices(cards: BinderCard[]): Promise<Record<number, number | null>> {
  const token = await getCardTraderToken();
  if (!token) return Object.fromEntries(cards.map((card) => [card.id, null]));
  const headers = { Authorization: `Bearer ${token}` };
  const result: Record<number, number | null> = Object.fromEntries(cards.map((card) => [card.id, null]));
  const catalog = await getCatalog(token);
  const groups = new Map<number, BinderCard[]>();

  for (const card of cards) {
    if (!card.setName) continue;
    const game = catalog.games.find((item) => gameMatches(card.game, item.name) || gameMatches(card.game, item.display_name));
    const gameId = Number(game?.id);
    if (!Number.isFinite(gameId)) continue;
    const setName = normalize(card.setName);
    const expansion = catalog.expansions.find((item) => {
      if (Number(item.game_id) !== gameId) return false;
      const expansionName = normalize(item.name);
      return expansionName === setName || normalize(item.code) === setName ||
        (setName.length >= 5 && (expansionName.includes(setName) || setName.includes(expansionName)));
    });
    const expansionId = Number(expansion?.id);
    if (!Number.isFinite(expansionId)) continue;
    groups.set(expansionId, [...(groups.get(expansionId) ?? []), card]);
  }

  await Promise.all([...groups.entries()].map(async ([expansionId, expansionCards]) => {
    try {
      const [blueprintsResponse, productsResponse] = await Promise.all([
        fetch(`${CARDTRADER_API_BASE}/blueprints/export?expansion_id=${expansionId}`, { headers }),
        fetch(`${CARDTRADER_API_BASE}/marketplace/products?expansion_id=${expansionId}`, { headers }),
      ]);
      if (!blueprintsResponse.ok || !productsResponse.ok) return;
      const [blueprintsPayload, productsPayload] = await Promise.all([blueprintsResponse.json(), productsResponse.json()]);
      const blueprints = responseItems(blueprintsPayload);
      const productMap = productsPayload && typeof productsPayload === 'object' && !Array.isArray(productsPayload)
        ? productsPayload as ApiRecord
        : {};
      const allProducts = responseItems(productsPayload);

      for (const card of expansionCards) {
        const matchingBlueprints = blueprints.filter((blueprint) => blueprintMatches(blueprint, card));
        const matchingBlueprintIds = new Set(matchingBlueprints.map((blueprint) => String(blueprint.id)));
        const numberedProductIds = new Set(allProducts.flatMap((product) => {
          const properties = (product.properties_hash ?? product.properties) as ApiRecord | undefined;
          const productNumber = normalize(properties?.collector_number ?? properties?.collectorNumber);
          return card.collectorNumber && productNumber === normalize(card.collectorNumber) && product.blueprint_id != null
            ? [String(product.blueprint_id)]
            : [];
        }));
        const blueprintIds = numberedProductIds.size
          ? new Set([...matchingBlueprintIds].filter((id) => numberedProductIds.has(id)).concat(
              matchingBlueprintIds.size ? [] : [...numberedProductIds],
            ))
          : matchingBlueprintIds;
        const products = [...blueprintIds].flatMap((blueprintId) => {
          const blueprintProducts = productMap[blueprintId];
          if (Array.isArray(blueprintProducts)) return blueprintProducts as ApiRecord[];
          return allProducts.filter((product) => String(product.blueprint_id) === blueprintId);
        });
        if (!blueprintIds.size) continue;
        const prices = products.map(productPrice).filter((price): price is number => price !== null && price >= 0);
        result[card.id] = prices.length ? Math.min(...prices) : null;
      }
    } catch {
      // One unavailable expansion should not discard prices from the others.
    }
  }));

  return result;
}

export async function verifyCardTraderToken(token: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const cleanToken = token.trim();
  if (!cleanToken) return { ok: false, message: 'Inserisci il token.' };

  try {
    const response = await fetch(`${CARDTRADER_API_BASE}/info`, {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });

    if (!response.ok) {
      if (response.status === 401) return { ok: false, message: 'Token non valido o revocato.' };
      return { ok: false, message: `CardTrader ha risposto con errore ${response.status}.` };
    }

    return { ok: true };
  } catch {
    return { ok: false, message: 'Impossibile contattare CardTrader.' };
  }
}
