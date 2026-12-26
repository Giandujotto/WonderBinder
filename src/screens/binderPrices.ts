import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useFocusEffect } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { setCardImage, type BinderCard } from '../db/cards';
import { getCardTraderPrices, getCardTraderToken, type PriceMatch } from '../catalog/cardtrader';
import { getCardmarketPrices, type MarketPrice } from '../catalog/cardmarket';
import { farAboveMarket } from '../catalog/offers';

export type PriceSource = 'cardmarket' | 'cardtrader';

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

/**
 * Cardmarket prices for every card, and CardTrader prices when a token is configured. Loaded again
 * only when a card changes in a way that changes its price (not on every refresh of the binder).
 */
export function useBinderPrices(db: SQLiteDatabase, allCards: BinderCard[], setAllCards: Dispatch<SetStateAction<BinderCard[]>>) {
  const [prices, setPrices] = useState<Record<number, PriceMatch | null> | null>(null);
  const [marketPrices, setMarketPrices] = useState<Record<number, MarketPrice> | null>(null);
  /** Whether a CardTrader token is saved; null until known. Read again on focus: it is entered in the settings. */
  const [hasCardTrader, setHasCardTrader] = useState<boolean | null>(null);
  useFocusEffect(useCallback(() => {
    void getCardTraderToken().then((token) => setHasCardTrader(Boolean(token))).catch(() => setHasCardTrader(false));
  }, []));

  const priceKey = allCards.map((card) => `${card.id}:${card.externalId}:${card.setName}:${card.collectorNumber}:${card.rarity}:${card.language}:${card.condition}:${card.foil}`).join('|');
  useEffect(() => {
    let active = true;
    void (async () => {
      if (!allCards.length) {
        if (active) setMarketPrices(null);
        return;
      }
      const found = await getCardmarketPrices(allCards).catch(() => null);
      if (active && found) setMarketPrices(found);
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priceKey captures the relevant card fields.
  }, [priceKey]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!allCards.length || !hasCardTrader) {
        if (active) setPrices(null);
        return;
      }
      const found = await getCardTraderPrices(allCards, (known) => { if (active) setPrices(known); }, () => active).catch(() => null);
      if (!active) return;
      if (found) setPrices(found.prices);
      // Offline: the saved prices stay, the others are shown as missing rather than still loading.
      else setPrices((known) => Object.fromEntries(allCards.map((card) => [card.id, known?.[card.id] ?? null])));
      // Yu-Gi-Oh!: CardTrader's picture of the exact version (alternate artworks) replaces the usual one.
      const changed = Object.entries(found?.images ?? {})
        .map(([id, uri]) => ({ id: Number(id), uri }))
        .filter(({ id, uri }) => allCards.find((card) => card.id === id)?.imageUri !== uri);
      if (!changed.length) return;
      for (const { id, uri } of changed) await setCardImage(db, id, uri);
      if (active) setAllCards((current) => current.map((card) => ({ ...card, imageUri: changed.find((item) => item.id === card.id)?.uri ?? card.imageUri })));
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- priceKey captures the relevant card fields.
  }, [priceKey, hasCardTrader]);

  return { prices, marketPrices, hasCardTrader };
}
