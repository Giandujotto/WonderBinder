import { describe, expect, it } from '@jest/globals';
import { onePieceBlueprints, onePieceExpansion, onePiecePromoExpansions } from '../catalog/onepieceOffers';
import { onePieceProducts, PROMO_DONS } from '../catalog/onepiecePrices';
import type { CatalogPrinting } from '../catalog/types';

// Names as CardTrader writes them.
const expansions = ['OP-07: 500 Years into the Future Promos', 'OP-07: 500 Years into the Future', 'OP-05: 1st Anniversary Tournament Cards', 'OP-05: Awakening of the New Era',
  'ST-17: Starter Deck Donquixote Doflamingo', 'ST-27 Starter Deck Black Marshall.D.Teach', 'ST-21 : Starter Deck EX Gear 5', 'PRB-01: The Best - Premium Booster',
  'EB-04: Egghead Crisis', "OP-14: The Azure Sea's Seven Promos", "OP-14: The Azure Sea's Seven"].map((name) => ({ name }));

describe('onePieceExpansion', () => {
  it.each([
    ['OP-07', 'OP07-001', 'OP-07: 500 Years into the Future'],
    ['OP-05', 'OP05-034', 'OP-05: Awakening of the New Era'],
    ['ST-17', 'OP02-054', 'ST-17: Starter Deck Donquixote Doflamingo'],
    ['ST-27', 'ST27-001', 'ST-27 Starter Deck Black Marshall.D.Teach'],
    ['ST-21', 'ST21-001', 'ST-21 : Starter Deck EX Gear 5'],
    ['PRB-01', 'OP01-016', 'PRB-01: The Best - Premium Booster'],
    ['OP14-EB04', 'OP14-020', "OP-14: The Azure Sea's Seven"],
    ['OP14-EB04', 'EB04-010', 'EB-04: Egghead Crisis'],
  ])('finds %s for %s', (set, number, name) => {
    expect(onePieceExpansion(expansions, set, number)?.name).toBe(name);
  });

  it('finds nothing for promos and unknown sets', () => {
    expect(onePieceExpansion(expansions, 'Promo', 'OP05-034')).toBeUndefined();
    expect(onePieceExpansion(expansions, 'OP-18', 'OP18-001')).toBeUndefined();
    expect(onePieceExpansion(expansions, undefined, null)).toBeUndefined();
  });
});

describe('onePieceBlueprints', () => {
  const print = (id: number, number: string, version: string | null = null, ids: number[] = []) => ({ id, name: 'Baby 5', version, fixed_properties: { collector_number: number }, card_market_ids: ids });
  const all = [print(1, 'OP05-034'), print(2, 'OP05-034a', 'Alternate Art'), print(3, 'OP05-034b', 'Manga Alternate Art'), print(4, 'OP05-033')];
  const ids = (name: string, blueprints = all, match?: Parameters<typeof onePieceBlueprints>[2]) =>
    onePieceBlueprints({ name, nameEn: 'Baby 5', collectorNumber: 'OP05-034' }, blueprints, match).map((item) => item.id);

  it('keeps ordinary card, alternate art and manga apart', () => {
    expect(ids('Baby 5')).toEqual([1]);
    expect(ids('Baby 5 (Arte alternativa)')).toEqual([2]);
    expect(ids('Baby 5 (Arte alternativa · Manga)')).toEqual([3]);
  });

  it('gives nothing rather than the price of another version', () => {
    expect(ids('Baby 5 (Arte alternativa)', [all[0]])).toEqual([]);
    expect(ids('Baby 5', [all[1]])).toEqual([]);
  });

  it('trusts a certain Cardmarket number, and uses an uncertain one only to choose among equals', () => {
    const twins = [print(1, 'OP05-034', null, [10]), print(2, 'OP05-034', null, [20]), print(3, 'OP05-034a', 'Alternate Art', [30])];
    expect(ids('Baby 5', twins, { idProduct: 20, certain: true })).toEqual([2]);
    expect(ids('Baby 5', twins, { idProduct: 20, certain: false })).toEqual([2]);
    expect(ids('Baby 5', twins, { idProduct: 30, certain: false })).toEqual([1, 2]);
  });
});

describe('cheap cards on Cardmarket', () => {
  const printing = (extra: Partial<CatalogPrinting>) => ({ game: 'onepiece', language: 'en', ...extra }) as CatalogPrinting;
  it('prices Gecko Moria of Starter Deck 3 and the plain DON!!', () => {
    const prices: Record<number, number> = { 1: 1.7, 2: 0.03, 3: 0.05, 4: 0.68 };
    const found = onePieceProducts([
      printing({ externalId: 'ST03-004', name: 'Gecko Moria', setCode: 'ST-03', setId: 'ST-03', collectorNumber: 'ST03-004', finishLabel: 'Normale', marketUsd: 0.19 }),
      printing({ externalId: 'don:base', name: 'DON!!', setCode: 'Promo', setId: 'promo', finishLabel: 'Normale' }),
    ], [[1, 'Gecko Moria (ST03-004)', 5239], [2, 'Gecko Moria (ST03-004)', 5239], [3, 'DON!!', PROMO_DONS], [4, 'DON!!', PROMO_DONS]], new Map([['ST03', 5239]]), (id) => prices[id] ?? null);
    expect(found.get('ST03-004')).toEqual({ idProduct: 2, certain: false });
    expect(found.get('don:base')).toEqual({ idProduct: 3, certain: false });
  });
});

describe('One Piece promos on CardTrader', () => {
  const promo = (name: string, nameEn: string, collectorNumber: string | null) => ({ name, nameEn, collectorNumber, setName: 'One Piece Promotion Cards' });
  const sets = ['OP-01: Romance Dawn', 'One Piece Promos', 'One Piece Products', 'Judge Promos', 'Store Tournaments Promos'].map((name) => ({ name }));
  const sold = (id: number, version: string | null) => ({ id, name: 'Nami', version, fixed_properties: { collector_number: 'OP01-016' } });

  it('finds the plain DON!! among the cards of the first booster', () => {
    const don = promo('DON!!', 'DON!!', null);
    expect(onePiecePromoExpansions(sets, don).map((set) => set.name)).toEqual(['OP-01: Romance Dawn']);
    const list = [{ id: 1, name: 'DON!!', version: 'Luffy' }, { id: 2, name: 'DON!!', version: 'Non-Foil' }, { id: 3, name: 'Nami', version: null }];
    expect(onePieceBlueprints(don, list, { setCode: 'Promo', idProduct: 5, certain: false }).map((item) => item.id)).toEqual([2]);
    expect(onePieceBlueprints({ ...don, name: 'DON!! (Luffy)' }, list).map((item) => item.id)).toEqual([1]);
  });

  it('looks for a promo where it was given out', () => {
    expect(onePiecePromoExpansions(sets, promo('Nami (Judge Pack Vol. 5)', 'Nami', 'OP01-016')).map((set) => set.name)).toEqual(['Judge Promos', 'One Piece Promos', 'One Piece Products']);
    expect(onePiecePromoExpansions(sets, { name: 'Nami', setName: 'Romance Dawn' })).toEqual([]);
  });

  it('never takes the price of another promo of the same card', () => {
    const ids = (tag: string, list: ReturnType<typeof sold>[], expansion = 'One Piece Promos') => onePieceBlueprints(promo(`Nami (${tag})`, 'Nami', 'OP01-016'), list, undefined, expansion).map((item) => item.id);
    const list = [sold(1, 'Event Pack Vol. 1'), sold(2, 'Event Pack Vol. 2'), sold(3, 'One Piece Film Red Promo')];
    expect(ids('Event Pack Vol. 2', list)).toEqual([2]);
    expect(ids('One Piece Film Red', list)).toEqual([3]);
    expect(ids('Event Pack Vol. 4', list)).toEqual([]);
    expect(ids('Pirates Party Vol. 1', [sold(1, 'Event Pack')])).toEqual([]);
    expect(ids('Judge Pack Vol. 5', [sold(4, null)], 'Judge Promos')).toEqual([4]);
  });
});
