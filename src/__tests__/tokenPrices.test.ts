import { expect, it, jest } from '@jest/globals';
import type { BinderCard } from '../db/cards';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('../catalog/onepiece', () => ({}));
jest.mock('../catalog/lorcana', () => ({}));
jest.mock('../catalog/riftbound', () => ({}));
jest.mock('../catalog/pokemon', () => ({}));
jest.mock('../catalog/yugioh', () => ({}));
jest.mock('../catalog/scryfall', () => ({
  scryfallCollection: async (ids: { id: string }[]) => ids.map(({ id }) => ({ id, lang: 'en', name: id, prices: id === 'priced' ? { eur: '1.50' } : { eur: null } })),
}));

const card = (id: number, externalId: string, setName: string, foil = false) => ({ id, externalId, setName, foil, game: 'magic', source: 'scryfall', language: 'en' }) as BinderCard;

it('takes the price of Magic tokens from the Cardmarket file, only when there are some', async () => {
  const fetched = jest.fn(async () => ({ ok: true, json: async () => ({ prices: { kaito: [0.59, 0.76, 1], dungeon: [0.16, null, 0], other: [9, 9, 1] } }) }));
  globalThis.fetch = fetched as unknown as typeof fetch;
  const { getCardmarketPrices } = jest.requireActual<typeof import('../catalog/cardmarket')>('../catalog/cardmarket');
  expect(await getCardmarketPrices([card(1, 'priced', 'Dominaria'), card(2, 'unpriced', 'Dominaria')])).toMatchObject({ 1: { price: 1.5 }, 2: { price: null } });
  expect(fetched).not.toHaveBeenCalled();
  expect(await getCardmarketPrices([card(1, 'kaito', 'Neon Tokens', true), card(2, 'dungeon', 'Realms Tokens', true), card(3, 'missing', 'Realms Tokens')])).toEqual({
    1: { price: 0.76, note: undefined }, 2: { price: 0.16, note: 'non foil · versione stimata' }, 3: { price: null, note: undefined },
  });
  expect(fetched).toHaveBeenCalledTimes(1);
});
