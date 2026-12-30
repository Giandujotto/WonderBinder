import type { BinderCard, GameId } from '../db/cards';
import { cached, cachedEach, inBatches, type Renewal } from './cache';
import { allOnePiecePrintings } from './onepiece';
import { loadLorcana } from './lorcana';
import { loadRiftbound } from './riftbound';
import { riftProducts, type GuideProduct } from './riftPrices';
import { englishExpansions, onePieceProducts, PROMO_DONS, printingOf, type MarketProduct } from './onepiecePrices';
import type { OnePieceMatch } from './onepieceOffers';
import { scryfallCollection, type ScryfallCard } from './scryfall';
import { pokemonCardId } from './pokemon';
import { yugiohPasscode } from './yugioh';
import { MAGIC_TOKEN_PRICES_URL } from './config';
import { isTokenSet } from './offers';

/**
 * Cardmarket prices, read from the free catalogs that republish them (Cardmarket itself offers no
 * public API for an app like this, and its pages must not be scraped):
 * - Magic: Scryfall "eur" / "eur_foil" (Cardmarket trend of the printing, English copy);
 * - Pokémon: TCGdex "cardmarket.trend" / "trend-holo";
 * - One Piece, Lorcana and Riftbound: the price guide Cardmarket itself publishes as a daily file;
 * - Yu-Gi-Oh!: YGOPRODeck "cardmarket_price", one price per card (cheapest printing).
 */
export type MarketPrice = {
  price: number | null;
  /** What the price refers to when it is not exactly the owned copy. */
  note?: string;
};

const HOUR = 60 * 60 * 1000;

function toNumber(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

// --- Magic ---------------------------------------------------------------------------------------

type MagicEntry = Pick<ScryfallCard, 'prices'> & { fromEnglish: boolean; englishId?: string; marketId?: number };

/** What Scryfall says of each printing, by its id: one entry each, so a new card only fetches its own. */
async function magicEntries(cards: BinderCard[], renewal?: Renewal): Promise<Record<string, MagicEntry | null>> {
  const ids = [...new Set(cards.filter((card) => card.source === 'scryfall').map((card) => card.externalId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return {};
  return cachedEach('cardmarket:scryfall:v3', ids, async (missing) => {
    const owned = await scryfallCollection(missing.map((id) => ({ id })));
    // Non-English printings carry no prices on Scryfall: read the English printing of the same number.
    const needEnglish = owned.filter((card) => card.lang !== 'en' && card.set && card.collector_number);
    const english = needEnglish.length
      ? await scryfallCollection(needEnglish.map((card) => ({ set: card.set as string, collector_number: card.collector_number as string })))
      : [];
    const englishByNumber = new Map(english.map((card) => [`${card.set}:${card.collector_number}`, card]));
    const map: Record<string, MagicEntry> = {};
    for (const card of owned) {
      const en = card.lang !== 'en' ? englishByNumber.get(`${card.set}:${card.collector_number}`) : undefined;
      map[card.id] = {
        prices: en?.prices ?? card.prices,
        fromEnglish: Boolean(en),
        englishId: en?.id,
        marketId: en?.cardmarket_id ?? card.cardmarket_id,
      };
    }
    return map;
  }, 24 * HOUR, renewal);
}

/** The English printing and the Cardmarket product of each Magic card, which find it on CardTrader. */
export async function magicLinks(cards: BinderCard[]): Promise<Map<number, { englishId?: string; marketId?: number }>> {
  const byId = await magicEntries(cards).catch(() => ({} as Record<string, MagicEntry | null>));
  return new Map(cards.flatMap((card) => {
    const found = card.externalId ? byId[card.externalId] : null;
    return found ? [[card.id, found] as const] : [];
  }));
}

/** Normal and foil trend by Scryfall id, and whether the product is certainly that token. */
type TokenPrices = Record<string, [number | null, number | null, 0 | 1]>;
/** Tokens, emblems and dungeons, which Scryfall does not link to Cardmarket. */
function tokenPrices(renewal?: Renewal): Promise<TokenPrices> {
  return cached('cardmarket:magicTokens:v1', async () => {
    const response = await fetch(MAGIC_TOKEN_PRICES_URL, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Prezzi dei token non disponibili (${response.status}).`);
    return ((await response.json()) as { prices?: TokenPrices }).prices ?? {};
  }, 24 * HOUR, renewal);
}

async function magicPrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  if (!cards.length) return;
  const byId = await magicEntries(cards, renewal);
  const unpriced = (card: BinderCard) => { const found = byId[card.externalId ?? '']; return !toNumber(found?.prices?.eur) && !toNumber(found?.prices?.eur_foil); };
  const tokens = cards.some((card) => isTokenSet(card.setName) && unpriced(card)) ? await tokenPrices(renewal).catch(() => null) : null;
  for (const card of cards) {
    const found = card.externalId ? byId[card.externalId] : undefined;
    const token = card.externalId && unpriced(card) ? tokens?.[card.externalId] : undefined;
    if (token) {
      const market = fromGuide(card, [token[0], token[1]]);
      result[card.id] = { ...market, note: [market.note, token[2] ? undefined : 'versione stimata'].filter(Boolean).join(' · ') || undefined };
      continue;
    }
    if (!found) continue;
    const normal = toNumber(found.prices?.eur);
    const foil = toNumber(found.prices?.eur_foil);
    const price = card.foil ? foil ?? normal : normal ?? foil;
    const finishDiffers = price !== null && (card.foil ? foil === null : normal === null);
    result[card.id] = {
      price,
      note: finishDiffers ? (card.foil ? 'non foil' : 'foil') : undefined,
    };
  }
}

// --- Pokémon -------------------------------------------------------------------------------------

type TcgdexCard = { pricing?: TcgdexPricing; variants?: { normal?: boolean }; variants_detailed?: { pricing?: TcgdexPricing }[] };
type TcgdexPricing = { cardmarket?: { trend?: number | null; avg?: number | null; 'trend-holo'?: number | null; 'avg-holo'?: number | null } };

async function pokemonPrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  await inBatches(cards.filter((card) => card.externalId), 4, async (card) => {
    const id = pokemonCardId(card.externalId as string);
    const pricing = await cached(`cardmarket:tcgdex:v2:${id}`, async () => {
      const response = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`TCGdex ${response.status}`);
      const found = (await response.json()) as TcgdexCard;
      const prices = found.pricing ?? found.variants_detailed?.find((variant) => variant.pricing?.cardmarket)?.pricing;
      return prices?.cardmarket ? { cardmarket: prices.cardmarket, holoOnly: found.variants?.normal === false } : null;
    }, 24 * HOUR, renewal);
    const market = pricing?.cardmarket;
    if (!market) return;
    const normal = toNumber(market.trend) ?? toNumber(market.avg);
    const holo = toNumber(market['trend-holo']) ?? toNumber(market['avg-holo']);
    const price = card.foil ? holo ?? normal : normal ?? holo;
    result[card.id] = {
      price,
      // Cards made only holo have a single price, whatever the finish chosen for the copy.
      note: price !== null && !pricing.holoOnly && (card.foil ? holo === null : normal === null) ? (card.foil ? 'non holo' : 'holo') : undefined,
    };
  });
}

// --- Yu-Gi-Oh! -----------------------------------------------------------------------------------

async function yugiohPrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  const passcodes = [...new Set(cards.map((card) => card.externalId && yugiohPasscode(card.externalId)).filter((id): id is string => Boolean(id && /^\d+$/.test(id))))];
  if (!passcodes.length) return;
  const prices: Record<string, number | null> = {};
  for (let start = 0; start < passcodes.length; start += 50) {
    const chunk = passcodes.slice(start, start + 50);
    Object.assign(prices, await cachedEach<number | null>('cardmarket:ygoprodeck:v2', chunk, async (missing) => {
      const response = await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${missing.join(',')}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`YGOPRODeck ${response.status}`);
      const data = ((await response.json()) as { data?: { id: number; card_prices?: { cardmarket_price?: string }[] }[] }).data ?? [];
      return Object.fromEntries(data.map((card) => [String(card.id), toNumber(card.card_prices?.[0]?.cardmarket_price)]));
    }, 24 * HOUR, renewal).catch(() => ({})));
  }
  for (const card of cards) {
    const price = card.externalId ? prices[yugiohPasscode(card.externalId)] ?? null : null;
    if (price !== null) result[card.id] = { price, note: 'minimo tra le stampe' };
  }
}

// --- One Piece, Lorcana and Riftbound: Cardmarket's own daily price guide --------------------------

const DOWNLOADS = 'https://downloads.s3.cardmarket.com/productCatalog';
type GuideRow = { idProduct: number; trend?: number | null; avg?: number | null; 'trend-foil'?: number | null; 'avg-foil'?: number | null };
/** Trend of each product, normal and foil. */
type Guide = Record<string, [number | null, number | null]>;

function priceGuide(gameNumber: number, renewal?: Renewal): Promise<Guide> {
  return cached(`cardmarket:guide:${gameNumber}`, async () => {
    const response = await fetch(`${DOWNLOADS}/priceGuide/price_guide_${gameNumber}.json`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Listino Cardmarket non disponibile (${response.status}).`);
    const rows = ((await response.json()) as { priceGuides?: GuideRow[] }).priceGuides ?? [];
    return Object.fromEntries(rows.map((row) => [row.idProduct, [toNumber(row.trend) ?? toNumber(row.avg), toNumber(row['trend-foil']) ?? toNumber(row['avg-foil'])]]));
  }, 24 * HOUR, renewal);
}

function fromGuide(card: BinderCard, prices: [number | null, number | null] | undefined): MarketPrice {
  if (!prices) return { price: null };
  const [normal, foil] = prices;
  const price = card.foil ? foil ?? normal : normal ?? foil;
  return { price, note: price !== null && (card.foil ? foil === null : normal === null) ? (card.foil ? 'non foil' : 'foil') : undefined };
}

async function productList(file: string): Promise<GuideProduct[]> {
  const response = await fetch(`${DOWNLOADS}/productList/${file}.json`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Listino Cardmarket non disponibile (${response.status}).`);
  return ((await response.json()) as { products?: GuideProduct[] }).products ?? [];
}

/** The One Piece products of the English expansions, the only ones kept on the phone. */
function onePieceListings(): Promise<{ products: MarketProduct[]; expansions: [string, number][] }> {
  return cached('cardmarket:onepiece:v1', async () => {
    const [singles, sealed] = (await Promise.all([productList('products_singles_18'), productList('products_nonsingles_18')]))
      .map((list) => list.map(({ idProduct, name, idExpansion }): MarketProduct => [idProduct, name, idExpansion]));
    const expansions = englishExpansions(singles, sealed);
    const kept = new Set([...expansions.values(), PROMO_DONS]);
    return { products: singles.filter(([, , expansion]) => kept.has(expansion)), expansions: [...expansions] };
  }, 24 * HOUR);
}

async function onePiecePrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  if (!cards.length) return;
  const [printings, { products, expansions }, guide] = await Promise.all([allOnePiecePrintings(), onePieceListings(), priceGuide(18, renewal)]);
  const found = onePieceProducts(printings, products, new Map(expansions), (id) => guide[id]?.[0] ?? null);
  const byId = new Map(printings.map((printing) => [printing.externalId, printing]));
  for (const card of cards) {
    const printing = printingOf(card, byId);
    const match = printing && found.get(printing.externalId);
    const price = match ? guide[match.idProduct]?.[0] ?? null : null;
    if (match && price !== null) result[card.id] = { price, note: match.certain ? undefined : 'versione stimata' };
  }
}

/** Set and Cardmarket product of each One Piece card, which find it on CardTrader; without the product when the lists are missing. */
export async function onePieceMatches(cards: BinderCard[]): Promise<Map<number, OnePieceMatch>> {
  const result = new Map<number, OnePieceMatch>();
  if (!cards.length) return result;
  const printings = await allOnePiecePrintings().catch(() => []);
  const lists = await Promise.all([onePieceListings(), priceGuide(18)]).catch(() => null);
  const found = lists ? onePieceProducts(printings, lists[0].products, new Map(lists[0].expansions), (id) => lists[1][id]?.[0] ?? null) : undefined;
  const byId = new Map(printings.map((printing) => [printing.externalId, printing]));
  for (const card of cards) {
    const printing = printingOf(card, byId);
    if (printing) result.set(card.id, { setCode: printing.setCode, ...found?.get(printing.externalId) });
  }
  return result;
}

async function lorcanaPrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  if (!cards.length) return;
  const [catalog, guide] = await Promise.all([loadLorcana(), priceGuide(19, renewal)]);
  for (const card of cards) {
    const product = card.externalId ? catalog.byId.get(card.externalId)?.card.externalLinks?.cardmarketId : undefined;
    if (product) result[card.id] = fromGuide(card, guide[product]);
  }
}

async function riftboundPrices(cards: BinderCard[], result: Record<number, MarketPrice>, renewal?: Renewal) {
  if (!cards.length) return;
  const [catalog, guide, products] = await Promise.all([
    loadRiftbound(),
    priceGuide(22, renewal),
    cached('cardmarket:products:22', async () => {
      return (await productList('products_singles_22')).map(({ idProduct, name, idExpansion }) => ({ idProduct, name, idExpansion }));
    }, 24 * HOUR),
  ]);
  const found = riftProducts(catalog, products, (id) => guide[id]?.[0] ?? guide[id]?.[1] ?? null);
  for (const card of cards) {
    const match = card.externalId ? found.get(card.externalId) : undefined;
    if (!match) continue;
    const market = fromGuide(card, guide[match.idProduct]);
    result[card.id] = market.price === null ? market : { ...market, note: [market.note, match.certain ? undefined : 'versione stimata'].filter(Boolean).join(' · ') || undefined };
  }
}

/** Market price for each card (price null when no free source has it). With `renewal` the saved ones are read again. */
export async function getCardmarketPrices(cards: BinderCard[], renewal?: Renewal): Promise<Record<number, MarketPrice>> {
  const result: Record<number, MarketPrice> = Object.fromEntries(
    cards.map((card) => [card.id, { price: null }]),
  );
  const ofGame = (game: GameId) => cards.filter((card) => card.game === game);
  await Promise.all([
    magicPrices(ofGame('magic').filter((card) => card.source === 'scryfall'), result, renewal).catch(() => undefined),
    pokemonPrices(ofGame('pokemon').filter((card) => card.source === 'tcgdex'), result, renewal).catch(() => undefined),
    yugiohPrices(ofGame('yugioh'), result, renewal).catch(() => undefined),
    onePiecePrices(ofGame('onepiece'), result, renewal).catch(() => undefined),
    lorcanaPrices(ofGame('lorcana'), result, renewal).catch(() => undefined),
    riftboundPrices(ofGame('riftbound'), result, renewal).catch(() => undefined),
  ]);
  return result;
}
