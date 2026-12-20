import type { BinderCard, GameId } from '../db/cards';
import { cached } from './cache';
import { scryfallCollection, type ScryfallCard } from './scryfall';
import { pokemonCardId } from './pokemon';
import { yugiohPasscode } from './yugioh';

/**
 * Cardmarket prices, read from the free catalogs that republish them (Cardmarket itself offers no
 * public API for an app like this, and its pages must not be scraped):
 * - Magic: Scryfall "eur" / "eur_foil" (Cardmarket trend of the printing, English copy);
 * - Pokémon: TCGdex "cardmarket.trend" / "trend-holo";
 * - Yu-Gi-Oh!: YGOPRODeck "cardmarket_price", one price per card (cheapest printing).
 * One Piece has no free Cardmarket source: only the link to search it.
 */
export type MarketPrice = {
  price: number | null;
  /** What the price refers to when it is not exactly the owned copy. */
  note?: string;
  /** Page of the card on Cardmarket (product page when known, otherwise a search). */
  url: string;
};

const HOUR = 60 * 60 * 1000;
const CARDMARKET_GAMES: Record<GameId, string> = { magic: 'Magic', yugioh: 'YuGiOh', onepiece: 'OnePiece', pokemon: 'Pokemon' };

export function cardmarketSearchUrl(game: GameId, query: string) {
  return `https://www.cardmarket.com/it/${CARDMARKET_GAMES[game]}/Products/Search?searchString=${encodeURIComponent(query)}`;
}

function searchQuery(card: BinderCard) {
  if (card.game === 'onepiece' && card.collectorNumber) return card.collectorNumber;
  return card.nameEn ?? card.name;
}

function toNumber(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number) && number > 0 ? number : null;
}

/** Up to `limit` requests at a time. */
async function inBatches<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  for (let start = 0; start < items.length; start += limit) {
    await Promise.all(items.slice(start, start + limit).map((item) => run(item).catch(() => undefined)));
  }
}

// --- Magic ---------------------------------------------------------------------------------------

async function magicPrices(cards: BinderCard[], result: Record<number, MarketPrice>) {
  const ids = [...new Set(cards.map((card) => card.externalId).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return;
  const byId = await cached(`cardmarket:scryfall:${ids.sort().join(',')}`, async () => {
    const owned = await scryfallCollection(ids.map((id) => ({ id })));
    // Non-English printings carry no prices on Scryfall: read the English printing of the same number.
    const needEnglish = owned.filter((card) => card.lang !== 'en' && card.set && card.collector_number);
    const english = needEnglish.length
      ? await scryfallCollection(needEnglish.map((card) => ({ set: card.set as string, collector_number: card.collector_number as string })))
      : [];
    const englishByNumber = new Map(english.map((card) => [`${card.set}:${card.collector_number}`, card]));
    const map: Record<string, Pick<ScryfallCard, 'prices' | 'purchase_uris'> & { fromEnglish: boolean }> = {};
    for (const card of owned) {
      const en = card.lang !== 'en' ? englishByNumber.get(`${card.set}:${card.collector_number}`) : undefined;
      map[card.id] = {
        prices: en?.prices ?? card.prices,
        purchase_uris: card.purchase_uris ?? en?.purchase_uris,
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
      url: found.purchase_uris?.cardmarket ?? result[card.id].url,
    };
  }
}

// --- Pokémon -------------------------------------------------------------------------------------

type TcgdexPricing = { cardmarket?: { idProduct?: number; trend?: number | null; avg?: number | null; 'trend-holo'?: number | null; 'avg-holo'?: number | null } };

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
      url: market.idProduct ? `https://www.cardmarket.com/it/Pokemon/Products?idProduct=${market.idProduct}` : result[card.id].url,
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
    Object.assign(prices, await cached(`cardmarket:ygoprodeck:${chunk.join(',')}`, async () => {
      const response = await fetch(`https://db.ygoprodeck.com/api/v7/cardinfo.php?id=${chunk.join(',')}`, { headers: { Accept: 'application/json' } });
      if (!response.ok) return {};
      const data = ((await response.json()) as { data?: { id: number; card_prices?: { cardmarket_price?: string }[] }[] }).data ?? [];
      return Object.fromEntries(data.map((card) => [String(card.id), toNumber(card.card_prices?.[0]?.cardmarket_price)]));
    }, 12 * HOUR).catch(() => ({})));
  }
  for (const card of cards) {
    const price = card.externalId ? prices[yugiohPasscode(card.externalId)] ?? null : null;
    if (price !== null) result[card.id] = { ...result[card.id], price, note: 'minimo tra le stampe' };
  }
}

/** Cardmarket price and link for each card (price null when no free source has it). */
export async function getCardmarketPrices(cards: BinderCard[]): Promise<Record<number, MarketPrice>> {
  const result: Record<number, MarketPrice> = Object.fromEntries(
    cards.map((card) => [card.id, { price: null, url: cardmarketSearchUrl(card.game, searchQuery(card)) }]),
  );
  const ofGame = (game: GameId) => cards.filter((card) => card.game === game);
  await Promise.all([
    magicPrices(ofGame('magic').filter((card) => card.source === 'scryfall'), result).catch(() => undefined),
    pokemonPrices(ofGame('pokemon').filter((card) => card.source === 'tcgdex'), result).catch(() => undefined),
    yugiohPrices(ofGame('yugioh'), result).catch(() => undefined),
  ]);
  return result;
}
