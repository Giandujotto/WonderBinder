import { describe, expect, it, jest } from '@jest/globals';
import { englishExpansions, onePieceProducts, pairByPrice, printingOf, PROMO_DONS, type MarketProduct } from '../catalog/onepiecePrices';
import { pickOnePieceVersion } from '../catalog/onepieceVersions';
import type { CatalogPrinting } from '../catalog/types';
import { readOnePieceRarity } from '../scanner/codes';
import { counterOf, gameFacets, NO_FILTERS, passesGameFilters } from '../screens/gameFilters';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({}));

const print = (externalId: string, finishLabel: string, marketUsd: number | undefined, extra: Partial<CatalogPrinting> = {}): CatalogPrinting =>
  ({ game: 'onepiece', externalId, name: externalId, setCode: 'OP-01', setName: 'Romance Dawn', collectorNumber: 'OP01-078', finishLabel, marketUsd, ...extra });

describe('Cardmarket prices for One Piece', () => {
  const singles: MarketProduct[] = [
    [1, 'Boa Hancock (OP01-078)', 10], [2, 'Boa Hancock (OP01-078)', 10], [3, 'Boa Hancock (OP01-078)', 11], [4, 'Zoro (ST16-001)', 20], [5, 'Zoro (ST16-001)', 30], [6, 'Uta (ST16-002)', 30], [7, 'x (OP06-001)', 30], [8, 'x (OP06-002)', 30], [9, 'x (OP06-003)', 30],
  ];
  const sealed: MarketProduct[] = [[90, 'Romance Dawn Booster', 10], [91, 'Romance Dawn Booster (Non-English)', 11], [92, 'Starter Deck: Green Uta', 20], [93, 'The Best Vol.2 Booster', 30]];
  const expansions = englishExpansions(singles, sealed);
  const prices: Record<number, number> = { 1: 0.5, 2: 80, 3: 0.1 };
  const priceOf = (id: number) => prices[id] ?? null;

  it('uses the English set, and the deck rather than the booster that reprints it', () => {
    expect(expansions.get('OP01')).toBe(10);
    expect(expansions.get('ST16')).toBe(20);
  });
  it('keeps the versions apart', () => {
    const found = onePieceProducts([print('alt', 'Arte alternativa', 64), print('base', 'Normale', 0.87)], singles, expansions, priceOf);
    expect(found.get('base')).toEqual({ idProduct: 1, certain: true });
    expect(found.get('alt')).toEqual({ idProduct: 2, certain: true });
  });
  it('gives no price to a version that fits none, and none to promos', () => {
    const found = onePieceProducts([print('manga', 'Manga', 2000), print('base', 'Normale', 0.87), print('promo', 'Promo', 1, { setId: 'promo', setCode: 'Promo' })], singles, expansions, priceOf);
    expect(found.has('manga')).toBe(false);
    expect(found.get('base')).toEqual({ idProduct: 1, certain: false });
    expect(found.has('promo')).toBe(false);
  });
  it('pairs from the cheapest', () => {
    expect(pairByPrice([1, 50], [0.7, 40, 900])).toEqual([[0, 0], [1, 1]]);
    expect(pairByPrice([1], [500])).toEqual([]);
  });
  it('tells DON!! cards by artwork, Gold and double pack', () => {
    const don = (id: string, nameEn: string, label = 'Normale') => print(id, label, undefined, { nameEn, name: label === 'Normale' ? nameEn : `${nameEn} (${label})`, collectorNumber: undefined });
    const list: MarketProduct[] = [[21, 'DON!! (PRB Ace)', 10], [22, 'DON!! (PRB Ace)', 10], [23, 'DON!! (PRB Ace)', 10], [24, 'DON!! (PRB Uta)', 10], [25, 'DON!! (DP06 Buggy)', PROMO_DONS], [26, 'DON!! (DP07 Koby)', PROMO_DONS]];
    const found = onePieceProducts([don('ace', 'DON!! (Ace)'), don('gold', 'DON!! (Ace)', 'Gold'), don('dp', 'DON!! (Buggy)', 'Double Pack Set Vol. 6')], list, expansions, (id) => id === 23 ? 160 : id - 20);
    expect(found.get('ace')?.idProduct).toBe(21);
    expect(found.get('gold')?.idProduct).toBe(23);
    expect(found.get('dp')?.idProduct).toBe(25);
  });
  it('wants the same set for a shared id', () => {
    const byId = new Map([['base', print('base', 'Normale', 1)]]);
    expect(printingOf({ externalId: 'base', setName: 'Romance Dawn' }, byId)).toBeDefined();
    expect(printingOf({ externalId: 'base', setName: 'Promo' }, byId)).toBeUndefined();
    expect(printingOf({ externalId: null, setName: null }, byId)).toBeUndefined();
  });
});

describe('rarity box read by the scanner', () => {
  const line = (text: string, left = 300, top = 500) => ({ text, left, top, height: 20 });
  it('is read after the code or in a line next to it', () => {
    expect(readOnePieceRarity([], line('OP05-119 SEC 2'))).toBe('SEC');
    expect(readOnePieceRarity([], line('OP05-119SR'))).toBe('SR');
    const code = line('OP05-119');
    expect(readOnePieceRarity([code, line('TR', 420, 502)], code)).toBe('TR');
    expect(readOnePieceRarity([code, line('C', 420, 200)], code)).toBeNull();
    expect(readOnePieceRarity([], line('OP05-119 CREW'))).toBeNull();
  });
  it('tells a TR from the ordinary card, and does not drop the star', () => {
    const all = [print('base', 'Normale', 1, { rarity: 'R' }), print('alt', 'Arte alternativa', 1, { rarity: 'C' }), print('tr', 'TR', 1, { rarity: 'TR', setCode: 'OP-11' })];
    expect(pickOnePieceVersion(all, { star: false, special: false, rarity: 'TR' })).toMatchObject({ printing: { externalId: 'tr' }, certain: true });
    expect(pickOnePieceVersion(all, { star: false, special: false, rarity: 'R' })).toMatchObject({ printing: { externalId: 'base' } });
    expect(pickOnePieceVersion(all, { star: true, special: false, rarity: 'R' })).toMatchObject({ printing: { externalId: 'alt' } });
  });
});

describe('counter filter', () => {
  const data = (kind: string, counter?: string) => ({ identity: 'x', nameEn: 'x', kind, stats: counter ? [['Counter', counter] as [string, string]] : [] });
  it('is for characters only', () => {
    expect(counterOf('onepiece', data('Character', '2000'))).toBe('2000');
    expect(counterOf('onepiece', data('Character'))).toBe('0');
    expect(counterOf('onepiece', data('Event'))).toBeNull();
    expect(gameFacets('onepiece', [data('Character', '2000'), data('Character', '0'), data('Character', '1000'), data('Leader')]).counter).toEqual(['0', '1000', '2000']);
    expect(passesGameFilters('onepiece', { ...NO_FILTERS, counter: '1000' }, { data: data('Character', '2000'), quantity: 1, inCollection: false })).toBe(false);
  });
});
