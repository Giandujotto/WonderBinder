import { describe, expect, it, jest } from '@jest/globals';
import type { CatalogPrinting } from '../catalog/types';

jest.mock('../catalog/cache', () => ({}));

// eslint-disable-next-line import/first -- after the mock.
import { printingOf, usEstimate } from '../catalog/usPrices';

const now = Date.parse('2026-12-22');
const card = (externalId: string, setName: string, marketUsd?: number, marketUsdDate = '2026-12-22'): CatalogPrinting =>
  ({ game: 'onepiece', externalId, name: 'Donquixote Doflamingo', setName, marketUsd, marketUsdDate });
const byId = new Map([card('OP01-060', 'Romance Dawn', 0.37), card('OP01-060_p1', 'Romance Dawn', 197.42)].map((item) => [item.externalId, item]));

describe('US prices for One Piece', () => {
  it('keeps the versions apart', () => {
    expect(usEstimate(printingOf({ externalId: 'OP01-060', setName: 'Romance Dawn' }, byId), 0.93, now)).toEqual({ price: 0.34, note: 'stima USA' });
    expect(usEstimate(printingOf({ externalId: 'OP01-060_p1', setName: 'Romance Dawn' }, byId), 0.93, now)?.price).toBe(183.6);
  });
  it('gives no price for another set, an unknown card or a missing price', () => {
    expect(printingOf({ externalId: 'OP01-060', setName: 'One Piece Promotion Cards' }, byId)).toBeUndefined();
    expect(printingOf({ externalId: null, setName: null }, byId)).toBeUndefined();
    expect(usEstimate(card('x', 'y'), 0.93, now)).toBeNull();
  });
  it('shows the date of an old price', () => {
    expect(usEstimate(card('x', 'y', 1, '2026-10-06'), 1, now)?.note).toBe('stima USA del 06/10/2026');
  });
});
