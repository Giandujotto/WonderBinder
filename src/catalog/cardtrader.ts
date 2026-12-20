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

/** CardTrader names cards in English; the binder shows the Italian name when there is one. */
function nameMatches(blueprint: ApiRecord, card: BinderCard): boolean {
  const name = normalize(blueprint.name);
  return [card.nameEn, card.name].some((candidate) => candidate && normalize(candidate) === name);
}

/**
 * Comparable collector number: "MAMS-IT040" and "MAMS-EN040" are the same card in two languages,
 * "025/165" is "25".
 */
function numberKey(value: unknown): string {
  const text = String(value ?? '').split('/')[0].replace(/-([A-Za-z]{1,2})(?=\d)/, '-');
  return normalize(text).replace(/^0+/, '');
}

/** A property whose name ends with the given suffix (e.g. "collector_number", "yugioh_rarity"). */
function propertyEnding(record: unknown, suffix: string): unknown {
  if (!record || typeof record !== 'object') return undefined;
  return Object.entries(record as ApiRecord).find(([key]) => key.endsWith(suffix))?.[1];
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

// --- Closest offer ---------------------------------------------------------------------------

/** CardTrader's condition scale, best first, with the short labels shown in the app. */
const CT_CONDITIONS = ['Mint', 'Near Mint', 'Slightly Played', 'Moderately Played', 'Played', 'Heavily Played', 'Poor'];
const CT_SHORT = ['M', 'NM', 'SP', 'MP', 'PL', 'HP', 'PO'];
/** The app's (Cardmarket-style) conditions mapped onto CardTrader's, step by step. */
const APP_TO_CT: Record<string, number> = {
  Mint: 0, 'Near Mint': 1, Excellent: 2, Good: 3, 'Light Played': 4, Played: 5, Poor: 6,
};

const LANGUAGE_CODES: Record<string, string> = {
  english: 'en', italian: 'it', italiano: 'it', french: 'fr', german: 'de', spanish: 'es', portuguese: 'pt',
  japanese: 'ja', jp: 'ja', korean: 'ko', chinese: 'zh', 'simplified chinese': 'zh', 'traditional chinese': 'zh', russian: 'ru',
};
const LANGUAGE_NAMES: Record<string, string> = {
  en: 'inglese', it: 'italiano', fr: 'francese', de: 'tedesco', es: 'spagnolo', pt: 'portoghese', ja: 'giapponese', ko: 'coreano', zh: 'cinese', ru: 'russo',
};

function languageCode(value: unknown): string | null {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return null;
  return LANGUAGE_CODES[text] ?? (text.length === 2 ? text : null);
}

/** Reads language, condition and foil from a product, whatever the game's property names are. */
function productTraits(product: ApiRecord) {
  const properties = (product.properties_hash ?? product.properties ?? {}) as ApiRecord;
  let language: string | null = null;
  let foil = false;
  for (const [key, value] of Object.entries(properties)) {
    if (/language$/.test(key)) language = languageCode(value) ?? language;
    if (/(foil|reverse|holo)$/.test(key) && (value === true || value === 'true')) foil = true;
  }
  const condition = CT_CONDITIONS.indexOf(String(properties.condition ?? ''));
  return { language, foil, condition: condition >= 0 ? condition : null };
}

/** Lexicographic comparison: the first differing criterion decides. */
function isCloser(candidate: number[], current: number[]) {
  const index = candidate.findIndex((value, position) => value !== current[position]);
  return index >= 0 && candidate[index] < current[index];
}

export type PriceMatch = {
  /** Lowest price among the closest offers. */
  price: number;
  /** True when language, condition and finish all match the owned copy. */
  exact: boolean;
  /** What differs from the owned copy, e.g. ["inglese", "SP", "non foil"]. */
  differences: string[];
};

/**
 * Picks the offer closest to the owned copy: same language first, then the nearest condition, then
 * the same finish; English before other languages. Among equally close offers, the cheapest.
 */
function closestOffer(card: BinderCard, products: ApiRecord[]): PriceMatch | null {
  const wantedLanguage = card.language ?? (card.game === 'onepiece' ? 'en' : null);
  const wantedCondition = APP_TO_CT[card.condition] ?? 1;
  const careAboutFoil = card.game !== 'yugioh';
  let best: { key: number[]; match: PriceMatch } | null = null;
  for (const product of products) {
    if (product.graded === true) continue;
    const price = productPrice(product);
    if (price === null || price < 0) continue;
    const traits = productTraits(product);
    const languageRank = !wantedLanguage || !traits.language || traits.language === wantedLanguage ? 0 : traits.language === 'en' ? 1 : 2;
    const conditionGap = traits.condition === null ? 1 : Math.abs(traits.condition - wantedCondition);
    const foilGap = careAboutFoil && traits.foil !== card.foil ? 1 : 0;
    const key = [languageRank, conditionGap, foilGap, price];
    const differences = [
      languageRank && traits.language ? LANGUAGE_NAMES[traits.language] ?? traits.language.toUpperCase() : null,
      conditionGap && traits.condition !== null ? CT_SHORT[traits.condition] : null,
      foilGap ? (traits.foil ? 'foil' : 'non foil') : null,
    ].filter((value): value is string => Boolean(value));
    if (!best || isCloser(key, best.key)) {
      best = { key, match: { price, exact: differences.length === 0, differences } };
    }
  }
  return best?.match ?? null;
}

export async function getCardTraderPrices(cards: BinderCard[]): Promise<Record<number, PriceMatch | null>> {
  const result: Record<number, PriceMatch | null> = Object.fromEntries(cards.map((card) => [card.id, null]));
  const token = await getCardTraderToken();
  if (!token) return result;
  const headers = { Authorization: `Bearer ${token}` };
  const catalog = await getCatalog(token);
  const groups = new Map<number, BinderCard[]>();

  for (const card of cards) {
    if (!card.setName) continue;
    const game = catalog.games.find((item) => gameMatches(card.game, item.name) || gameMatches(card.game, item.display_name));
    const gameId = Number(game?.id);
    if (!Number.isFinite(gameId)) continue;
    const setName = normalize(card.setName);
    const expansions = catalog.expansions.filter((item) => Number(item.game_id) === gameId);
    // Exact name or code first: "Dominaria" must not land on "Dominaria United".
    const expansion = expansions.find((item) => normalize(item.name) === setName || normalize(item.code) === setName)
      ?? (setName.length >= 5
        ? expansions
          .filter((item) => normalize(item.name).includes(setName) || setName.includes(normalize(item.name)))
          .sort((a, b) => Math.abs(normalize(a.name).length - setName.length) - Math.abs(normalize(b.name).length - setName.length))[0]
        : undefined);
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
      const productsOf = (blueprintId: string) => {
        const listed = productMap[blueprintId];
        return Array.isArray(listed) ? listed as ApiRecord[] : allProducts.filter((product) => String(product.blueprint_id) === blueprintId);
      };

      const propertiesOf = (product: ApiRecord) => (product.properties_hash ?? product.properties ?? {}) as ApiRecord;
      /** Keeps the blueprints that match, unless none does (then the filter is not informative). */
      const narrow = (ids: string[], test: (blueprint: ApiRecord | undefined, products: ApiRecord[]) => boolean) => {
        const kept = ids.filter((id) => test(blueprints.find((blueprint) => String(blueprint.id) === id), productsOf(id)));
        return kept.length ? kept : ids;
      };

      for (const card of expansionCards) {
        // Magic: the Scryfall id identifies the printing, but CardTrader links the English one, so an
        // Italian copy falls back to name and collector number.
        const exact = card.source === 'scryfall' && card.externalId
          ? blueprints.filter((blueprint) => blueprint.scryfall_id === card.externalId)
          : [];
        let blueprintIds = (exact.length ? exact : blueprints.filter((blueprint) => nameMatches(blueprint, card)))
          .map((blueprint) => String(blueprint.id));
        // Same name in several versions (alternate art, promos, rarities): narrow down by number, then rarity.
        if (blueprintIds.length > 1 && card.collectorNumber) {
          const wanted = numberKey(card.collectorNumber);
          blueprintIds = narrow(blueprintIds, (blueprint, products) => {
            const own = numberKey(propertyEnding(blueprint?.fixed_properties, 'collector_number') ?? blueprint?.collector_number);
            if (own) return own === wanted;
            return products.some((product) => numberKey(propertyEnding(propertiesOf(product), 'collector_number')) === wanted);
          });
        }
        if (blueprintIds.length > 1 && card.rarity) {
          const wanted = normalize(card.rarity);
          blueprintIds = narrow(blueprintIds, (blueprint, products) => {
            const own = normalize(propertyEnding(blueprint?.fixed_properties, 'rarity') ?? blueprint?.rarity);
            if (own) return own === wanted;
            return products.some((product) => normalize(propertyEnding(propertiesOf(product), 'rarity')) === wanted);
          });
        }
        result[card.id] = closestOffer(card, blueprintIds.flatMap(productsOf));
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
