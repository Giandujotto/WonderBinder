import type { BinderCard } from '../db/cards';
import { getCardmarketPrices, type MarketPrice } from './cardmarket';
import { getCardTraderPrices, getCardTraderToken, type PriceMatch } from './cardtrader';
import { farAboveMarket } from './offers';

export type PriceSource = 'cardmarket' | 'cardtrader';
export const SOURCE_NAMES: Record<PriceSource, string> = { cardmarket: 'Cardmarket', cardtrader: 'CardTrader' };

/** The price shown for a card, from the chosen source. */
export type ShownPrice = { price: number | null; approximate: boolean; note: string };

export function shownPrice(
  source: PriceSource,
  card: BinderCard,
  cardmarket: Record<number, MarketPrice> | null,
  cardtrader: Record<number, PriceMatch | null | undefined> | null,
): ShownPrice | undefined {
  if (source === 'cardtrader') {
    if (!cardtrader) return undefined;
    const match = cardtrader[card.id];
    // Still being searched: not the same as without a price.
    if (match === undefined) return undefined;
    // An offer out of the market would inflate the total: the Cardmarket trend is closer to the value.
    const market = cardmarket?.[card.id];
    if (match && market && farAboveMarket(card, match.price, market)) {
      return { price: market.price, approximate: true, note: `Cardmarket · offerta a € ${match.price.toFixed(2)}` };
    }
    return match ? { price: match.price, approximate: !match.exact, note: match.differences.join(' · ') } : { price: null, approximate: false, note: '' };
  }
  if (!cardmarket) return undefined;
  const market = cardmarket[card.id];
  return { price: market?.price ?? null, approximate: Boolean(market?.note), note: market?.note ?? '' };
}

/** By card id; a card still being searched is missing. */
export type CollectionPrices = Record<number, { price: number | null }>;

/** Where totals, trends and decks take their prices from: CardTrader as soon as there is a token. */
export async function collectionSource(): Promise<PriceSource> {
  return (await getCardTraderToken().catch(() => null)) ? 'cardtrader' : 'cardmarket';
}

/**
 * The prices behind totals, trends, alerts and decks, the same ones the binder shows. `onProgress`
 * gets those known so far, saved ones first. `isActive` false stops the search: what was found stays saved.
 */
export async function getCollectionPrices(
  source: PriceSource,
  cards: BinderCard[],
  onProgress?: (prices: CollectionPrices) => void,
  isActive?: () => boolean,
): Promise<CollectionPrices> {
  if (source === 'cardmarket') return getCardmarketPrices(cards);
  // Only Magic has a reference that says when an offer is out of the market.
  const market = await getCardmarketPrices(cards.filter((card) => card.game === 'magic')).catch(() => null);
  const toPrices = (found: Record<number, PriceMatch | null>): CollectionPrices => Object.fromEntries(cards.flatMap((card) => {
    const shown = shownPrice('cardtrader', card, market, found);
    return shown ? [[card.id, { price: shown.price }]] : [];
  }));
  return toPrices((await getCardTraderPrices(cards, (known) => onProgress?.(toPrices(known)), isActive)).prices);
}
