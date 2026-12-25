import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { BinderCard } from '../db/cards';
import { cached, inBatches, readCached, writeCached } from './cache';
import { getCardmarketPrices, onePieceMatches } from './cardmarket';
import { loadLorcana } from './lorcana';
import { onePieceBlueprints, onePieceExpansion } from './onepieceOffers';
import { artOf, closestOffer, farAboveMarket, findExpansion, isTokenSet, looksAlternate, normalize, numberKey, tokenNumberKey, type PriceMatch } from './offers';

export type { PriceMatch } from './offers';

const HOUR = 60 * 60 * 1000;
/** Offers change during the day: a price is reused for a few hours, then read again. */
const PRICE_TTL = 6 * HOUR;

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

async function getCatalog(token: string): Promise<CardTraderCatalog> {
  if (!catalogPromise || catalogToken !== token) {
    catalogToken = token;
    const headers = { Authorization: `Bearer ${token}` };
    // Games and expansions are the same for every account and change rarely: kept for a day.
    catalogPromise = cached('cardtrader:catalog:v1', async () => {
      const [gamesResponse, expansionsResponse] = await Promise.all([
        fetch(`${CARDTRADER_API_BASE}/games`, { headers }),
        fetch(`${CARDTRADER_API_BASE}/expansions`, { headers }),
      ]);
      if (!gamesResponse.ok || !expansionsResponse.ok) throw new Error('CardTrader catalog request failed');
      const [games, expansions] = await Promise.all([gamesResponse.json(), expansionsResponse.json()]);
      // Only the fields the app reads, so the stored copy stays small.
      const pick = (items: ApiRecord[], keys: string[]) => items.map((item) => Object.fromEntries(keys.map((key) => [key, item[key]])));
      return {
        games: pick(responseItems(games), ['id', 'name', 'display_name']),
        expansions: pick(responseItems(expansions), ['id', 'game_id', 'name', 'code']),
      };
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
    lorcana: ['lorcana'],
    riftbound: ['riftbound'],
  };
  return (aliases[gameId] ?? []).some((alias) => normalizedName.includes(alias));
}

/** CardTrader names cards in English; the binder shows the Italian name when there is one. */
function nameMatches(blueprint: ApiRecord, card: BinderCard): boolean {
  const name = normalize(blueprint.name);
  return [card.nameEn, card.name].some((candidate) => candidate && normalize(candidate) === name);
}

/** A property whose name ends with the given suffix (e.g. "collector_number", "yugioh_rarity"). */
function propertyEnding(record: unknown, suffix: string): unknown {
  if (!record || typeof record !== 'object') return undefined;
  return Object.entries(record as ApiRecord).find(([key]) => key.endsWith(suffix))?.[1];
}

/** Picture of a blueprint, as an absolute URL ("image_url", or "image.url" in older payloads). */
function blueprintImage(blueprint: ApiRecord | undefined): string | null {
  if (!blueprint) return null;
  const image = blueprint.image as ApiRecord | undefined;
  const show = image?.show as ApiRecord | undefined;
  const raw = [blueprint.image_url, image?.url, show?.url].find((value) => typeof value === 'string' && value.length > 0) as string | undefined;
  if (!raw) return null;
  return raw.startsWith('/') ? `https://www.cardtrader.com${raw}` : raw;
}

const IMAGE_TTL = 30 * 24 * HOUR;
/** The printing decides the picture: card and artwork (in the id), set number and rarity. */
const imageCacheKey = (card: BinderCard) => `cardtrader:image:v2:${card.externalId ?? ''}:${card.setName ?? ''}:${card.collectorNumber ?? ''}:${card.rarity ?? ''}`;

/** Everything the closest offer depends on: a change to the copy asks CardTrader again. */
function priceCacheKey(card: BinderCard) {
  return ['cardtrader:price:v3', card.game, card.externalId ?? normalize(card.nameEn ?? card.name), card.setName, card.collectorNumber, card.rarity, card.language, card.condition, card.foil ? 1 : 0]
    .map((part) => part ?? '')
    .join(':');
}

/**
 * A request to CardTrader. An expansion nobody asked for lately is prepared on the spot, and meanwhile
 * the answer is 503 with the seconds to wait: asked again, up to a minute in all.
 */
async function requestList(path: string, headers: Record<string, string>): Promise<Response> {
  let waited = 0;
  for (;;) {
    const response = await fetch(`${CARDTRADER_API_BASE}/${path}`, { headers });
    if (response.status !== 503 && response.status !== 429) return response;
    const seconds = Math.min(Math.max(Number(response.headers.get('Retry-After')) || 5, 1), 30);
    if (waited + seconds > 60) return response;
    waited += seconds;
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

/** Offers of one blueprint in the copy's language and finish; empty when the request fails. */
async function blueprintOffers(blueprintId: string, card: BinderCard, headers: Record<string, string>): Promise<ApiRecord[]> {
  const params = new URLSearchParams({ blueprint_id: blueprintId, foil: String(card.foil) });
  if (card.language) params.set('language', card.language);
  try {
    const response = await fetch(`${CARDTRADER_API_BASE}/marketplace/products?${params.toString()}`, { headers });
    return response.ok ? responseItems(await response.json()) : [];
  } catch {
    return [];
  }
}

/** CardTrader's id of each Lorcana card, from the catalog. */
async function lorcanaBlueprints(cards: BinderCard[]): Promise<Map<number, number>> {
  const lorcana = cards.filter((card) => card.game === 'lorcana' && card.externalId);
  if (!lorcana.length) return new Map();
  const catalog = await loadLorcana().catch(() => null);
  return new Map(lorcana.flatMap((card) => {
    const id = catalog?.byId.get(card.externalId as string)?.card.externalLinks?.cardTraderId;
    return id ? [[card.id, id] as const] : [];
  }));
}

export type CardTraderResult = {
  prices: Record<number, PriceMatch | null>;
  /**
   * Yu-Gi-Oh! pictures of the exact version (alternate artworks included), by card id. Only when one
   * blueprint matches set, number, rarity and artwork: otherwise the card keeps its picture.
   */
  images: Record<number, string>;
};

export async function getCardTraderPrices(cards: BinderCard[]): Promise<CardTraderResult> {
  const result: Record<number, PriceMatch | null> = Object.fromEntries(cards.map((card) => [card.id, null]));
  const images: Record<number, string> = {};
  const token = await getCardTraderToken();
  if (!token) return { prices: result, images };
  const headers = { Authorization: `Bearer ${token}` };
  const catalog = await getCatalog(token);
  const groups = new Map<number, BinderCard[]>();
  const onePiece = await onePieceMatches(cards.filter((card) => card.game === 'onepiece'));

  for (const card of cards) {
    if (!card.setName) continue;
    const hit = await readCached<PriceMatch | null>(priceCacheKey(card));
    // Yu-Gi-Oh! also wants the picture: without a stored answer the set is read again.
    const image = card.game === 'yugioh' && card.externalId ? await readCached<string | null>(imageCacheKey(card)) : null;
    if (image?.data) images[card.id] = image.data;
    if (hit && (card.game !== 'yugioh' || !card.externalId || image)) {
      result[card.id] = hit.data;
      continue;
    }
    const game = catalog.games.find((item) => gameMatches(card.game, item.name) || gameMatches(card.game, item.display_name));
    const gameId = Number(game?.id);
    if (!Number.isFinite(gameId)) continue;
    const expansions = catalog.expansions.filter((item) => Number(item.game_id) === gameId);
    const expansion = (card.game === 'onepiece' ? onePieceExpansion(expansions, onePiece.get(card.id)?.setCode, card.collectorNumber) : undefined)
      ?? findExpansion(expansions, card.setName);
    const expansionId = Number(expansion?.id);
    if (!Number.isFinite(expansionId)) continue;
    groups.set(expansionId, [...(groups.get(expansionId) ?? []), card]);
  }

  const lorcanaIds = await lorcanaBlueprints(cards);
  // Each expansion is a large download: two at a time, within CardTrader's rate limits.
  await inBatches([...groups.entries()], 2, async ([expansionId, expansionCards]) => {
    try {
      const [blueprintsResponse, productsResponse] = await Promise.all([
        requestList(`blueprints/export?expansion_id=${expansionId}`, headers),
        requestList(`marketplace/products?expansion_id=${expansionId}`, headers),
      ]);
      if (!blueprintsResponse.ok || !productsResponse.ok) return;
      const [blueprintsPayload, productsPayload] = await Promise.all([blueprintsResponse.json(), productsResponse.json()]);
      const blueprints = responseItems(blueprintsPayload);
      const productMap = productsPayload && typeof productsPayload === 'object' && !Array.isArray(productsPayload)
        ? productsPayload as ApiRecord
        : {};
      const blueprintById = new Map(blueprints.map((blueprint) => [String(blueprint.id), blueprint]));
      // Products grouped by blueprint once, instead of scanning all offers for every card.
      const productsByBlueprint = new Map<string, ApiRecord[]>();
      const hasMap = Object.values(productMap).some(Array.isArray);
      if (!hasMap) {
        for (const product of responseItems(productsPayload)) {
          const id = String(product.blueprint_id);
          productsByBlueprint.set(id, [...(productsByBlueprint.get(id) ?? []), product]);
        }
      }
      const productsOf = (blueprintId: string) => {
        const listed = productMap[blueprintId];
        return Array.isArray(listed) ? listed as ApiRecord[] : productsByBlueprint.get(blueprintId) ?? [];
      };

      const propertiesOf = (product: ApiRecord) => (product.properties_hash ?? product.properties ?? {}) as ApiRecord;
      /** Keeps the blueprints that match, unless none does (then the filter is not informative). */
      const narrow = (ids: string[], test: (blueprint: ApiRecord | undefined, products: ApiRecord[]) => boolean) => {
        const kept = ids.filter((id) => test(blueprintById.get(id), productsOf(id)));
        return kept.length ? kept : ids;
      };

      // Reference for spotting offers out of the market (cached, Magic only).
      const market = await getCardmarketPrices(expansionCards.filter((card) => card.game === 'magic'));

      for (const card of expansionCards) {
        // Magic: the Scryfall id identifies the printing, but CardTrader links the English one, so an
        // Italian copy falls back to name and collector number.
        const exact = card.source === 'scryfall' && card.externalId
          ? blueprints.filter((blueprint) => blueprint.scryfall_id === card.externalId)
          // Lorcana: the catalog gives CardTrader's own id of the printing.
          : lorcanaIds.has(card.id) ? blueprints.filter((blueprint) => Number(blueprint.id) === lorcanaIds.get(card.id)) : [];
        let blueprintIds = (exact.length ? exact
          : card.game === 'onepiece' ? onePieceBlueprints(card, blueprints, onePiece.get(card.id))
            : blueprints.filter((blueprint) => nameMatches(blueprint, card)))
          .map((blueprint) => String(blueprint.id));
        // Same name in several versions (alternate art, promos, rarities): narrow down by number, then rarity.
        if (blueprintIds.length > 1 && card.collectorNumber && card.game !== 'onepiece') {
          const keyOf = isTokenSet(card.setName) ? tokenNumberKey : numberKey;
          // Riftbound: "OGN-066A/298" here, "066a" there.
          const wanted = keyOf(card.game === 'riftbound' ? card.collectorNumber.replace(/^[A-Z]{2,3}-/, '') : card.collectorNumber);
          blueprintIds = narrow(blueprintIds, (blueprint, products) => {
            const own = keyOf(propertyEnding(blueprint?.fixed_properties, 'collector_number') ?? blueprint?.collector_number);
            if (own) return own === wanted;
            return products.some((product) => keyOf(propertyEnding(propertiesOf(product), 'collector_number')) === wanted);
          });
        }
        if (blueprintIds.length > 1 && card.rarity && card.game !== 'onepiece') {
          const wanted = normalize(card.rarity);
          blueprintIds = narrow(blueprintIds, (blueprint, products) => {
            const own = normalize(propertyEnding(blueprint?.fixed_properties, 'rarity') ?? blueprint?.rarity);
            if (own) return own === wanted;
            return products.some((product) => normalize(propertyEnding(propertiesOf(product), 'rarity')) === wanted);
          });
        }
        // Same number and rarity in two artworks (Rarity Collection…): the version name tells them apart.
        if (card.game === 'yugioh' && blueprintIds.length > 1) {
          const alternate = artOf(card.externalId) > 1;
          const byArt = blueprintIds.filter((id) => looksAlternate(blueprintById.get(id)) === alternate);
          if (byArt.length) blueprintIds = byArt;
        }
        const offers = blueprintIds.flatMap(productsOf);
        result[card.id] = closestOffer(card, offers);
        // Suspiciously dear: the list of the whole set may miss offers, so ask for this card alone.
        const first = result[card.id];
        if (first && card.game === 'onepiece' && blueprintIds.length > 1) {
          result[card.id] = { ...first, exact: false, differences: [...first.differences, 'versione stimata'] };
        }
        if (first && farAboveMarket(card, first.price, market[card.id])) {
          for (const id of blueprintIds) offers.push(...await blueprintOffers(id, card, headers));
          result[card.id] = closestOffer(card, offers);
        }
        await writeCached(priceCacheKey(card), result[card.id], PRICE_TTL);
        if (card.game === 'yugioh' && card.externalId) {
          // Only an unambiguous match: a wrong picture is worse than the usual one.
          // The blueprint must also agree on the artwork, alternate or not.
          const only = blueprintIds.length === 1 ? blueprintById.get(blueprintIds[0]) : undefined;
          const picture = only && looksAlternate(only) === artOf(card.externalId) > 1 ? blueprintImage(only) : null;
          if (picture) images[card.id] = picture;
          await writeCached(imageCacheKey(card), picture, IMAGE_TTL);
        }
      }
    } catch {
      // One unavailable expansion should not discard prices from the others.
    }
  });

  return { prices: result, images };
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
