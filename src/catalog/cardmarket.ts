import type { BinderCard, GameId } from '../db/cards';
import { cached, cachedEach, inBatches } from './cache';
import { allOnePiecePrintings } from './onepiece';
import { dollarsToEuros, printingOf, usEstimate } from './usPrices';
import { scryfallCollection, type ScryfallCard } from './scryfall';
import { pokemonCardId } from './pokemon';
import { yugiohPasscode } from './yugioh';

/**
 * Cardmarket prices, read from the free catalogs that republish them (Cardmarket itself offers no
 * public API for an app like this, and its pages must not be scraped):
 * - Magic: Scryfall "eur" / "eur_foil" (Cardmarket trend of the printing, English copy);
 * - Pokémon: TCGdex "cardmarket.trend" / "trend-holo";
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

type TcgdexPricing = { cardmarket?: { trend?: number | null; avg?: number | null; 'trend-holo'?: number | null; 'avg-holo'?: number | null } };

async function pokemonPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  await inBatches(cards.filter((card) => card.externalId), 4, async (card) => {
    const id = pokemonCardId(card.externalId as string);
    const pricing = await cached(`cardmarket:tcgdex:${id}`, async () => {
      const response = await fetch(`https://api.tcgdex.net/v2/en/cards/${encodeURIComponent(id)}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return null;
      return ((await response.json()) as { pricing?: TcgdexPricing }).pricing ?? null;
    }, 12 * HOUR);
    const market = pricing?.cardmarket;
    if (!market) return;
    const normal = toNumber(market.trend) ?? toNumber(market.avg);
    const holo = toNumber(market['trend-holo']) ?? toNumber(market['avg-holo']);
    const price = card.foil ? holo ?? normal : normal ?? holo;
    result[card.id] = {
      price,
      note: price !== null && (card.foil ? holo === null : normal === null) ? (card.foil ? 'non holo' : 'holo') : undefined,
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
  ]);
  return result;
}
