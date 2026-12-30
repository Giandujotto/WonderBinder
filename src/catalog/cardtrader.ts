import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import type { BinderCard } from '../db/cards';
import { cached, inBatches, readCached, writeCached, type Renewal } from './cache';
import { getCardmarketPrices, magicLinks, onePieceMatches } from './cardmarket';
import { loadLorcana } from './lorcana';
import { onePieceBlueprints, onePieceExpansion, onePiecePromoExpansions, type OnePieceMatch } from './onepieceOffers';
import { artOf, closestOffer, farAboveMarket, isTokenSet, looksAlternate, normalize, numberKey, tokenNumberKey, type PriceMatch } from './offers';
import { expansionsFor } from './setAliases';

export type { PriceMatch } from './offers';

const HOUR = 60 * 60 * 1000;
/** CardTrader renews the offers it gives us about once a day: asking more often returns the same ones. */
const PRICE_TTL = 24 * HOUR;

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

/** An older price is still shown, for up to a month, while the new one arrives. */
const PRICE_KEEP = 30 * 24 * HOUR;
type StoredPrice = { match: PriceMatch | null; at: number };

/** Everything the closest offer depends on: a change to the copy asks CardTrader again. */
function priceCacheKey(card: BinderCard) {
  return ['cardtrader:price:v4', card.game, card.externalId ?? normalize(card.nameEn ?? card.name), card.setName, card.collectorNumber, card.rarity, card.language, card.condition, card.foil ? 1 : 0]
    .map((part) => part ?? '')
    .join(':');
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** CardTrader accepts 10 offer requests a second: each one takes the next free moment. */
const OFFERS_GAP = 125;
let nextOffers = 0;
async function offersTurn(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextOffers);
  nextOffers = at + OFFERS_GAP;
  if (at > now) await wait(at - now);
}

/** Requests under way: when the binder changes meanwhile, the new search shares their answer. */
const underWay = new Map<string, Promise<unknown>>();

/**
 * A list from CardTrader. An expansion nobody asked for lately is prepared on the spot, and meanwhile
 * the answer is 503 with the seconds to wait: asked again, up to a minute in all.
 */
function requestList(path: string, headers: Record<string, string>): Promise<unknown> {
  const running = underWay.get(path);
  if (running) return running;
  const load = async () => {
    let waited = 0;
    for (;;) {
      if (path.startsWith('marketplace/')) await offersTurn();
      const response = await fetch(`${CARDTRADER_API_BASE}/${path}`, { headers });
      if (response.ok) return await response.json() as unknown;
      const seconds = Math.min(Math.max(Number(response.headers.get('Retry-After')) || 5, 1), 30);
      if ((response.status !== 503 && response.status !== 429) || waited + seconds > 60) throw new Error(`CardTrader ${response.status}`);
      waited += seconds;
      await wait(seconds * 1000);
    }
  };
  const request = load().finally(() => underWay.delete(path));
  underWay.set(path, request);
  return request;
}

/** Offers of one blueprint in the copy's language and finish; empty when the request fails. */
async function blueprintOffers(blueprintId: string, card: BinderCard, headers: Record<string, string>): Promise<ApiRecord[]> {
  const params = new URLSearchParams({ blueprint_id: blueprintId, foil: String(card.foil) });
  if (card.language) params.set('language', card.language);
  return requestList(`marketplace/products?${params.toString()}`, headers).then(responseItems).catch(() => []);
}

/** The cards CardTrader lists in an expansion: they hardly change, so they are kept for a week. */
const BLUEPRINTS_TTL = 7 * 24 * HOUR;
const BLUEPRINT_FIELDS = ['id', 'name', 'version', 'scryfall_id', 'card_market_ids', 'collector_number', 'rarity', 'fixed_properties', 'image_url', 'image'];

async function loadBlueprints(expansionId: number, headers: Record<string, string>, fresh = false): Promise<{ list: ApiRecord[]; at: number }> {
  const key = `cardtrader:blueprints:v1:${expansionId}`;
  const stored = fresh ? undefined : await readCached<{ list: ApiRecord[]; at: number }>(key);
  if (stored) return stored.data;
  const items = responseItems(await requestList(`blueprints/export?expansion_id=${expansionId}`, headers));
  // Only the fields the app reads, so the stored copy stays small.
  const list = items.map((item) => Object.fromEntries(BLUEPRINT_FIELDS.filter((field) => item[field] != null).map((field) => [field, item[field]])));
  const entry = { list, at: Date.now() };
  if (list.length) await writeCached(key, entry, BLUEPRINTS_TTL);
  return entry;
}

/** Up to this many cards of a set, their offers are asked one card at a time: small, quick answers. */
const FEW_BLUEPRINTS = 12;

/** Offers by blueprint: of the wanted ones only when they are few, otherwise of the whole expansion. */
async function loadOffers(expansionId: number, blueprintIds: string[], headers: Record<string, string>): Promise<Map<string, ApiRecord[]>> {
  const offers = new Map<string, ApiRecord[]>();
  if (blueprintIds.length <= FEW_BLUEPRINTS) {
    // A failed request leaves its blueprint out: that card is asked again next time.
    await Promise.all(blueprintIds.map((id) => requestList(`marketplace/products?blueprint_id=${id}`, headers)
      .then((payload) => { offers.set(id, responseItems(payload)); })
      .catch(() => undefined)));
    return offers;
  }
  for (const id of blueprintIds) offers.set(id, []);
  for (const product of responseItems(await requestList(`marketplace/products?expansion_id=${expansionId}`, headers))) {
    offers.get(String(product.blueprint_id))?.push(product);
  }
  return offers;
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

const propertiesOf = (product: ApiRecord) => (product.properties_hash ?? product.properties ?? {}) as ApiRecord;
const ownNumber = (blueprint: ApiRecord) => propertyEnding(blueprint.fixed_properties, 'collector_number') ?? blueprint.collector_number;
const ownRarity = (blueprint: ApiRecord) => propertyEnding(blueprint.fixed_properties, 'rarity') ?? blueprint.rarity;

/** The card's number as CardTrader writes it, in a form that can be compared. */
function numberTest(card: BinderCard): ((value: unknown) => boolean) | null {
  if (!card.collectorNumber || card.game === 'onepiece') return null;
  const keyOf = isTokenSet(card.setName) ? tokenNumberKey : numberKey;
  // Riftbound: "OGN-066A/298" here, "066a" there.
  const wanted = keyOf(card.game === 'riftbound' ? card.collectorNumber.replace(/^[A-Z]{2,3}-/, '') : card.collectorNumber);
  return (value) => keyOf(value) === wanted;
}

type Candidates = {
  blueprints: ApiRecord[];
  /** True when the printing itself was found, not only the name of the card. */
  sure: boolean;
};

/** The blueprints that can be this card, by what they say of themselves, before reading any offer. */
function candidatesOf(card: BinderCard, blueprints: ApiRecord[], lorcanaId: number | undefined, onePiece: OnePieceMatch | undefined, expansionName: string, magic: { englishId?: string; marketId?: number } | undefined): Candidates {
  // Magic: the Scryfall id identifies the printing, and CardTrader links the English one; else the
  // Cardmarket product. Failing both, name and collector number. Lorcana: the catalog gives CardTrader's own id.
  const linked = (test: (blueprint: ApiRecord) => boolean) => (card.source === 'scryfall' && card.externalId ? blueprints.filter(test) : []);
  const byScryfall = linked((blueprint) => Boolean(blueprint.scryfall_id) && (blueprint.scryfall_id === card.externalId || blueprint.scryfall_id === magic?.englishId));
  const exact = card.source === 'scryfall'
    ? byScryfall.length ? byScryfall : linked((blueprint) => magic?.marketId !== undefined && Array.isArray(blueprint.card_market_ids) && blueprint.card_market_ids.map(Number).includes(magic.marketId))
    : lorcanaId !== undefined ? blueprints.filter((blueprint) => Number(blueprint.id) === lorcanaId) : [];
  if (exact.length) return { blueprints: exact, sure: true };
  if (card.game === 'onepiece') {
    const found = onePieceBlueprints(card, blueprints, onePiece, expansionName);
    return { blueprints: found, sure: found.length > 0 };
  }
  let found = blueprints.filter((blueprint) => nameMatches(blueprint, card));
  const isNumber = numberTest(card);
  const sure = !isNumber || found.some((blueprint) => { const own = ownNumber(blueprint); return own ? isNumber(own) : false; });
  // Same name in several versions: those that declare another number or rarity are left out.
  const narrow = (test: (blueprint: ApiRecord) => boolean) => {
    const kept = found.filter(test);
    if (kept.length) found = kept;
  };
  if (isNumber) narrow((blueprint) => { const own = ownNumber(blueprint); return !own || isNumber(own); });
  if (card.rarity) {
    const wanted = normalize(card.rarity);
    narrow((blueprint) => { const own = normalize(ownRarity(blueprint)); return !own || own === wanted; });
  }
  // Same number and rarity in two artworks (Rarity Collection…): the version name tells them apart.
  if (card.game === 'yugioh') {
    const alternate = artOf(card.externalId) > 1;
    narrow((blueprint) => looksAlternate(blueprint) === alternate);
  }
  return { blueprints: found, sure };
}

/** Blueprints that do not declare number or rarity, told apart by what their offers say. */
function narrowByOffers(card: BinderCard, blueprints: ApiRecord[], offers: Map<string, ApiRecord[]>): ApiRecord[] {
  if (blueprints.length < 2 || card.game === 'onepiece') return blueprints;
  let found = blueprints;
  const narrow = (own: (blueprint: ApiRecord) => unknown, suffix: string, test: (value: unknown) => boolean) => {
    const kept = found.filter((blueprint) => own(blueprint)
      ? test(own(blueprint))
      : (offers.get(String(blueprint.id)) ?? []).some((product) => test(propertyEnding(propertiesOf(product), suffix))));
    if (kept.length) found = kept;
  };
  const isNumber = numberTest(card);
  if (isNumber) narrow(ownNumber, 'collector_number', isNumber);
  if (card.rarity) {
    const wanted = normalize(card.rarity);
    narrow(ownRarity, 'rarity', (value) => normalize(value) === wanted);
  }
  return found;
}

export type CardTraderResult = {
  /** By card id: null when there is no offer; a card still being searched is missing. */
  prices: Record<number, PriceMatch | null>;
  /**
   * Yu-Gi-Oh! pictures of the exact version (alternate artworks included), by card id. Only when one
   * blueprint matches set, number, rarity and artwork: otherwise the card keeps its picture.
   */
  images: Record<number, string>;
};

/**
 * CardTrader's prices. `onProgress` gets the prices known so far: first the saved ones, also when they
 * are being renewed, then the others as they arrive. `isActive` false stops the search. With `renewal`
 * the prices of the day are asked again too.
 */
export async function getCardTraderPrices(
  cards: BinderCard[],
  onProgress?: (prices: Record<number, PriceMatch | null>) => void,
  isActive: () => boolean = () => true,
  renewal?: Renewal,
): Promise<CardTraderResult> {
  const maxAge = renewal?.maxAge ?? PRICE_TTL;
  const result: Record<number, PriceMatch | null> = {};
  const images: Record<number, string> = {};
  const finish = () => {
    for (const card of cards) result[card.id] ??= null;
    return { prices: result, images };
  };
  const token = await getCardTraderToken();
  if (!token) return finish();
  const headers = { Authorization: `Bearer ${token}` };
  let told = 0;
  const tell = (now = false) => {
    if (!now && Date.now() - told < 700) return;
    told = Date.now();
    onProgress?.({ ...result });
  };

  const missing: BinderCard[] = [];
  await Promise.all(cards.map(async (card) => {
    if (!card.setName) { result[card.id] = null; return; }
    const hit = (await readCached<StoredPrice>(priceCacheKey(card)))?.data;
    // Yu-Gi-Oh! also wants the picture: without a stored answer the set is read again.
    const image = card.game === 'yugioh' && card.externalId ? await readCached<string | null>(imageCacheKey(card)) : null;
    if (image?.data) images[card.id] = image.data;
    if (hit) result[card.id] = hit.match;
    const fresh = hit && Date.now() - hit.at < maxAge;
    if (!fresh || (card.game === 'yugioh' && card.externalId && !image)) missing.push(card);
  }));
  tell(true);
  if (!missing.length) return finish();
  /** Cards with a new answer, "no offer" included. */
  const answered = new Set<number>();
  if (renewal) renewal.asked += missing.length;

  const [catalog, onePiece, lorcanaIds, market] = await Promise.all([
    getCatalog(token),
    onePieceMatches(missing.filter((card) => card.game === 'onepiece')),
    lorcanaBlueprints(missing),
    // Reference for spotting offers out of the market (cached, Magic only).
    getCardmarketPrices(missing.filter((card) => card.game === 'magic')).catch(() => ({} as Awaited<ReturnType<typeof getCardmarketPrices>>)),
  ]);

  const magic = await magicLinks(missing.filter((card) => card.game === 'magic'));

  const byGame = new Map<string, ApiRecord[]>();
  const expansionsOfGame = (gameId: string) => {
    const known = byGame.get(gameId);
    if (known) return known;
    const id = Number(catalog.games.find((item) => gameMatches(gameId, item.name) || gameMatches(gameId, item.display_name))?.id);
    const list = catalog.expansions.filter((item) => Number(item.game_id) === id);
    byGame.set(gameId, list);
    return list;
  };

  /** A card to search, with the expansions left and the best found so far by name only. */
  type Search = { card: BinderCard; expansions: number[]; weak?: { expansionId: number; blueprints: ApiRecord[] } };
  let searches: Search[] = missing.map((card) => {
    const list = expansionsOfGame(card.game);
    const coded = card.game === 'onepiece' ? onePieceExpansion(list, onePiece.get(card.id)?.setCode, card.collectorNumber) : undefined;
    const promos = card.game === 'onepiece' ? onePiecePromoExpansions(list, card) : [];
    const found = coded ? [coded] : promos.length ? promos : expansionsFor(card.game, list, card.setName as string);
    return { card, expansions: found.map((item) => Number(item.id)).filter(Number.isFinite) };
  });

  // A set CardTrader does not have is not a failure.
  const searched = searches.filter((search) => search.expansions.length).map((search) => search.card.id);

  const priceCards = async (expansionId: number, wanted: { card: BinderCard; blueprints: ApiRecord[]; sure: boolean }[]) => {
    const ids = [...new Set(wanted.flatMap((item) => item.blueprints.map((blueprint) => String(blueprint.id))))];
    const offersById = await loadOffers(expansionId, ids, headers);
    for (const { card, blueprints, sure } of wanted) {
      if (blueprints.some((blueprint) => !offersById.has(String(blueprint.id)))) continue;
      const kept = narrowByOffers(card, blueprints, offersById);
      const offers = kept.flatMap((blueprint) => offersById.get(String(blueprint.id)) ?? []);
      let match = closestOffer(card, offers);
      // Suspiciously dear: the list of the whole set may miss offers, so ask for this card alone.
      if (match && farAboveMarket(card, match.price, market[card.id])) {
        for (const blueprint of kept) offers.push(...await blueprintOffers(String(blueprint.id), card, headers));
        match = closestOffer(card, offers);
      }
      if (match && kept.length > 1 && (card.game === 'onepiece' || (card.game === 'magic' && !sure))) {
        match = { ...match, exact: false, differences: [...match.differences, 'versione stimata'] };
      }
      result[card.id] = match;
      answered.add(card.id);
      await writeCached<StoredPrice>(priceCacheKey(card), { match, at: Date.now() }, PRICE_KEEP);
      if (card.game === 'yugioh' && card.externalId) {
        // Only an unambiguous match: a wrong picture is worse than the usual one.
        // The blueprint must also agree on the artwork, alternate or not.
        const only = kept.length === 1 ? kept[0] : undefined;
        const picture = only && looksAlternate(only) === artOf(card.externalId) > 1 ? blueprintImage(only) : null;
        if (picture) images[card.id] = picture;
        await writeCached(imageCacheKey(card), picture, IMAGE_TTL);
      }
    }
    tell();
  };

  // Each card is searched in its first expansion; those not found there go on to the next one.
  while (searches.length && isActive()) {
    const groups = new Map<number, Search[]>();
    for (const search of searches) {
      const id = search.expansions[0];
      if (id !== undefined) groups.set(id, [...(groups.get(id) ?? []), search]);
    }
    const next: Search[] = [];
    // One unavailable expansion does not discard the prices of the others.
    await inBatches([...groups.entries()], 4, async ([expansionId, group]) => {
      if (!isActive()) return;
      const expansionName = String(catalog.expansions.find((item) => Number(item.id) === expansionId)?.name ?? '');
      let stored = await loadBlueprints(expansionId, headers);
      const look = () => group.map((search) => ({ search, found: candidatesOf(search.card, stored.list, lorcanaIds.get(search.card.id), onePiece.get(search.card.id), expansionName, magic.get(search.card.id)) }));
      let looked = look();
      // A card missing from an old copy may have been added since.
      if (looked.some(({ found }) => !found.blueprints.length) && Date.now() - stored.at > maxAge) {
        stored = await loadBlueprints(expansionId, headers, true).catch(() => stored);
        looked = look();
      }
      const wanted: Parameters<typeof priceCards>[1] = [];
      for (const { search, found } of looked) {
        const rest = search.expansions.slice(1);
        const weak = search.weak ?? (found.blueprints.length ? { expansionId, blueprints: found.blueprints } : undefined);
        if (found.sure && found.blueprints.length) wanted.push({ card: search.card, ...found });
        else if (rest.length) next.push({ card: search.card, expansions: rest, weak });
        else if (weak?.expansionId === expansionId) wanted.push({ card: search.card, blueprints: weak.blueprints, sure: false });
        else if (weak) next.push({ card: search.card, expansions: [], weak });
        else {
          // Not on CardTrader, as far as we know: asked again after a day.
          result[search.card.id] = null;
          answered.add(search.card.id);
          await writeCached<StoredPrice>(priceCacheKey(search.card), { match: null, at: Date.now() }, PRICE_KEEP);
        }
      }
      if (wanted.length) await priceCards(expansionId, wanted);
    });
    // Found by name only, in an expansion already passed.
    const late = new Map<number, Search[]>();
    for (const search of next) if (!search.expansions.length && search.weak) late.set(search.weak.expansionId, [...(late.get(search.weak.expansionId) ?? []), search]);
    if (isActive()) {
      await inBatches([...late.entries()], 4, ([expansionId, group]) => priceCards(expansionId, group.map(({ card, weak }) => ({ card, blueprints: weak?.blueprints ?? [], sure: false }))));
    }
    searches = next.filter((search) => search.expansions.length);
  }
  if (renewal) renewal.failed += searched.filter((id) => !answered.has(id)).length;
  return finish();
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
