import type { BinderCard, GameId } from '../db/cards';
import { cached, cachedEach, inBatches } from './cache';
import { allOnePiecePrintings } from './onepiece';
import { loadLorcana } from './lorcana';
import { loadRiftbound } from './riftbound';
import { riftProducts, type GuideProduct } from './riftPrices';
import { dollarsToEuros, printingOf, usEstimate } from './usPrices';
import { scryfallCollection, type ScryfallCard } from './scryfall';
import { pokemonCardId } from './pokemon';
import { yugiohPasscode } from './yugioh';

/**
 * Cardmarket prices, read from the free catalogs that republish them (Cardmarket itself offers no
 * public API for an app like this, and its pages must not be scraped):
 * - Magic: Scryfall "eur" / "eur_foil" (Cardmarket trend of the printing, English copy);
 * - Pokémon: TCGdex "cardmarket.trend" / "trend-holo";
 * - Lorcana and Riftbound: the price guide Cardmarket itself publishes as a daily file, one per game;
 * - Yu-Gi-Oh!: YGOPRODeck "cardmarket_price", one price per card (cheapest printing).
 * One Piece has no Cardmarket source that tells the versions apart: OPTCG API's US market price
 * (dollars, exact version) turned into euros, always marked as an estimate.
 */
export type MarketPrice = {
  price: number | null;
  /** What the price refers to when it is not exactly the owned copy. */
  note?: string;
};

/** Where the prices of a game come from, as shown to the user. */
export const marketLabel = (game: GameId) => (game === 'onepiece' ? 'Stima USA' : 'Cardmarket');

const HOUR = 60 * 60 * 1000;

function toNumber(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

// --- Magic ---------------------------------------------------------------------------------------

async function magicPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  const ids = [...new Set(cards.map((card) => card.externalId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return;
  // One entry per printing: a new card only fetches its own price.
  const byId = await cachedEach('cardmarket:scryfall:v2', ids, async (missing) => {
    const owned = await scryfallCollection(missing.map((id) => ({ id })));
    // Non-English printings carry no prices on Scryfall: read the English printing of the same number.
    const needEnglish = owned.filter((card) => card.lang !== 'en' && card.set && card.collector_number);
    const english = needEnglish.length
      ? await scryfallCollection(needEnglish.map((card) => ({ set: card.set as string, collector_number: card.collector_number as string })))
      : [];
    const englishByNumber = new Map(english.map((card) => [`${card.set}:${card.collector_number}`, card]));
    const map: Record<string, Pick<ScryfallCard, 'prices'> & { fromEnglish: boolean }> = {};
    for (const card of owned) {
      const en = card.lang !== 'en' ? englishByNumber.get(`${card.set}:${card.collector_number}`) : undefined;
      map[card.id] = {
        prices: en?.prices ?? card.prices,
        fromEnglish: Boolean(en),
      };
    }
    return map;
  }, 12 * HOUR);
  for (const card of cards) {
    const found = card.externalId ? byId[card.externalId] : undefined;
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

async function pokemonPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  await inBatches(cards.filter((card) => card.externalId), 4, async (card) => {
    const id = pokemonCardId(card.externalId as string);
    const pricing = await cached(`cardmarket:tcgdex:v2:${id}`, async () => {
      const response = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return null;
      const found = (await response.json()) as TcgdexCard;
      const prices = found.pricing ?? found.variants_detailed?.find((variant) => variant.pricing?.cardmarket)?.pricing;
      return prices?.cardmarket ? { cardmarket: prices.cardmarket, holoOnly: found.variants?.normal === false } : null;
    }, 12 * HOUR);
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

async function yugiohPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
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
    }, 12 * HOUR).catch(() => ({})));
  }
  for (const card of cards) {
    const price = card.externalId ? prices[yugiohPasscode(card.externalId)] ?? null : null;
    if (price !== null) result[card.id] = { price, note: 'minimo tra le stampe' };
  }
}

// --- One Piece -----------------------------------------------------------------------------------

async function onePiecePrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  if (!cards.length) return;
  const [printings, rate] = await Promise.all([allOnePiecePrintings(), dollarsToEuros()]);
  if (!rate) return;
  const byId = new Map(printings.map((printing) => [printing.externalId, printing]));
  for (const card of cards) {
    const estimate = usEstimate(printingOf(card, byId), rate);
    if (estimate) result[card.id] = estimate;
  }
}

// --- Lorcana and Riftbound: Cardmarket's own daily price guide -------------------------------------

const DOWNLOADS = 'https://downloads.s3.cardmarket.com/productCatalog';
type GuideRow = { idProduct: number; trend?: number | null; avg?: number | null; 'trend-foil'?: number | null; 'avg-foil'?: number | null };
/** Trend of each product, normal and foil. */
type Guide = Record<string, [number | null, number | null]>;

function priceGuide(gameNumber: number): Promise<Guide> {
  return cached(`cardmarket:guide:${gameNumber}`, async () => {
    const response = await fetch(`${DOWNLOADS}/priceGuide/price_guide_${gameNumber}.json`, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`Listino Cardmarket non disponibile (${response.status}).`);
    const rows = ((await response.json()) as { priceGuides?: GuideRow[] }).priceGuides ?? [];
    return Object.fromEntries(rows.map((row) => [row.idProduct, [toNumber(row.trend) ?? toNumber(row.avg), toNumber(row['trend-foil']) ?? toNumber(row['avg-foil'])]]));
  }, 12 * HOUR);
}

function fromGuide(card: BinderCard, prices: [number | null, number | null] | undefined): MarketPrice {
  if (!prices) return { price: null };
  const [normal, foil] = prices;
  const price = card.foil ? foil ?? normal : normal ?? foil;
  return { price, note: price !== null && (card.foil ? foil === null : normal === null) ? (card.foil ? 'non foil' : 'foil') : undefined };
}

async function lorcanaPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  if (!cards.length) return;
  const [catalog, guide] = await Promise.all([loadLorcana(), priceGuide(19)]);
  for (const card of cards) {
    const product = card.externalId ? catalog.byId.get(card.externalId)?.card.externalLinks?.cardmarketId : undefined;
    if (product) result[card.id] = fromGuide(card, guide[product]);
  }
}

async function riftboundPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  if (!cards.length) return;
  const [catalog, guide, products] = await Promise.all([
    loadRiftbound(),
    priceGuide(22),
    cached('cardmarket:products:22', async () => {
      const response = await fetch(`${DOWNLOADS}/productList/products_singles_22.json`, { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Listino Cardmarket non disponibile (${response.status}).`);
      const list = ((await response.json()) as { products?: GuideProduct[] }).products ?? [];
      return list.map(({ idProduct, name, idExpansion }) => ({ idProduct, name, idExpansion }));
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

/** Market price for each card (price null when no free source has it). */
export async function getCardmarketPrices(cards: BinderCard[]): Promise<Record<number, MarketPrice>> {
  const result: Record<number, MarketPrice> = Object.fromEntries(
    cards.map((card) => [card.id, { price: null }]),
  );
  const ofGame = (game: GameId) => cards.filter((card) => card.game === game);
  await Promise.all([
    magicPrices(ofGame('magic').filter((card) => card.source === 'scryfall'), result).catch(() => undefined),
    pokemonPrices(ofGame('pokemon').filter((card) => card.source === 'tcgdex'), result).catch(() => undefined),
    yugiohPrices(ofGame('yugioh'), result).catch(() => undefined),
    onePiecePrices(ofGame('onepiece'), result).catch(() => undefined),
    lorcanaPrices(ofGame('lorcana'), result).catch(() => undefined),
    riftboundPrices(ofGame('riftbound'), result).catch(() => undefined),
  ]);
  return result;
}
