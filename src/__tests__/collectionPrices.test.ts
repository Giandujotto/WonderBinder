import { beforeEach, expect, it, jest } from '@jest/globals';
import type { BinderCard } from '../db/cards';
import type { MarketPrice } from '../catalog/cardmarket';
import type { PriceMatch } from '../catalog/cardtrader';
import { collectionSource, getCollectionPrices, type CollectionPrices } from '../catalog/collectionPrices';

let mockToken: string | null = 'token';
let mockTrader: Record<number, PriceMatch | null> = {};
let mockMarket: Record<number, MarketPrice> = {};
const mockAsked: string[] = [];
jest.mock('../catalog/cardtrader', () => ({
  getCardTraderToken: async () => mockToken,
  getCardTraderPrices: async (cards: BinderCard[], onProgress?: (known: Record<number, PriceMatch | null>) => void) => {
    mockAsked.push(`cardtrader ${cards.length}`);
    onProgress?.({ 1: mockTrader[1] });
    return { prices: mockTrader, images: {} };
  },
}));
jest.mock('../catalog/cardmarket', () => ({
  getCardmarketPrices: async (cards: BinderCard[]) => { mockAsked.push(`cardmarket ${cards.map((card) => card.id).join()}`); return mockMarket; },
}));

const card = (id: number, game: string) => ({ id, game, language: 'it', foil: false }) as BinderCard;
const offer = (price: number): PriceMatch => ({ price, exact: true, differences: [] });
const cards = [card(1, 'yugioh'), card(2, 'magic'), card(3, 'onepiece')];
beforeEach(() => { mockToken = 'token'; mockAsked.length = 0; });

it('takes totals and trends from CardTrader when there is a token', async () => {
  expect(await collectionSource()).toBe('cardtrader');
  mockTrader = { 1: offer(4), 2: offer(123), 3: null };
  mockMarket = { 2: { price: 40 } };
  const seen: CollectionPrices[] = [];
  const prices = await getCollectionPrices('cardtrader', cards, (known) => seen.push(known));
  // An offer out of the market counts as the Cardmarket trend, as in the binder.
  expect(prices).toEqual({ 1: { price: 4 }, 2: { price: 40 }, 3: { price: null } });
  // Cards still being searched are missing, not without a price.
  expect(seen).toEqual([{ 1: { price: 4 } }]);
  expect(mockAsked).toEqual(['cardmarket 2', 'cardtrader 3']);
});

it('uses Cardmarket alone without a token', async () => {
  mockToken = null;
  expect(await collectionSource()).toBe('cardmarket');
  mockMarket = { 1: { price: 2 }, 2: { price: 40 }, 3: { price: null } };
  expect(await getCollectionPrices('cardmarket', cards)).toEqual(mockMarket);
  expect(mockAsked).toEqual(['cardmarket 1,2,3']);
});
