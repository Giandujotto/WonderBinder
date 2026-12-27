import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useFocusEffect } from 'expo-router';
import type { SQLiteDatabase } from 'expo-sqlite';
import { setCardImage, type BinderCard } from '../db/cards';
import { getCardTraderPrices, getCardTraderToken, type PriceMatch } from '../catalog/cardtrader';
import { getCardmarketPrices, type MarketPrice } from '../catalog/cardmarket';
import type { Renewal } from '../catalog/cache';
import type { PriceSource } from '../catalog/collectionPrices';

export { shownPrice, type PriceSource, type ShownPrice } from '../catalog/collectionPrices';

/** Prices read less than this ago are not asked again, however often the button is pressed. */
const RELOAD_AGE = 10 * 60 * 1000;
export type ReloadOutcome = 'updated' | 'recent' | 'partial' | 'failed';

/**
 * Cardmarket prices for every card, and CardTrader prices when a token is configured. Loaded again
 * only when a card changes in a way that changes its price (not on every refresh of the binder).
 */
export function useBinderPrices(db: SQLiteDatabase, allCards: BinderCard[], setAllCards: Dispatch<SetStateAction<BinderCard[]>>) {
  const [prices, setPrices] = useState<Record<number, PriceMatch | null> | null>(null);
  const [marketPrices, setMarketPrices] = useState<Record<number, MarketPrice> | null>(null);
  /** Whether a CardTrader token is saved; null until known. Read again on focus: it is entered in the settings. */
  const [hasCardTrader, setHasCardTrader] = useState<boolean | null>(null);
  /** CardTrader's prices are being searched, at opening or after a change. */
  const [searching, setSearching] = useState(false);
  const [reloading, setReloading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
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
        if (active) { setPrices(null); setSearching(false); }
        return;
      }
      setSearching(true);
      const found = await getCardTraderPrices(allCards, (known) => { if (active) setPrices(known); }, () => active).catch(() => null);
      if (!active) return;
      setSearching(false);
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

  /** Asks the prices of these cards again, before their 24 hours are over. The old ones stay until the new arrive. */
  const reload = async (source: PriceSource, cards: BinderCard[]): Promise<ReloadOutcome> => {
    const renewal: Renewal = { maxAge: RELOAD_AGE, asked: 0, failed: 0 };
    setReloading(true);
    try {
      if (source === 'cardtrader') {
        const merge = (known: Record<number, PriceMatch | null>) => { if (mounted.current) setPrices((current) => ({ ...current, ...known })); };
        merge((await getCardTraderPrices(cards, merge, () => mounted.current, renewal)).prices);
      } else {
        const found = await getCardmarketPrices(cards, renewal);
        if (mounted.current) setMarketPrices((current) => ({ ...current, ...found }));
      }
    } catch {
      return 'failed';
    } finally {
      if (mounted.current) setReloading(false);
    }
    if (!renewal.asked) return 'recent';
    if (!renewal.failed) return 'updated';
    return renewal.failed < renewal.asked ? 'partial' : 'failed';
  };

  return { prices, marketPrices, hasCardTrader, reload, reloading, searching };
}
