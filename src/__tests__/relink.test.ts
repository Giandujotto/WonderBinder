import { describe, expect, it, jest } from '@jest/globals';
import { findPrinting } from '../catalog/relink';
import type { CardCatalogProvider, CatalogPrinting } from '../catalog/types';
import type { BinderCard } from '../db/cards';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: () => null }));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {} }));
jest.mock('expo-file-system', () => ({}));
jest.mock('expo-secure-store', () => ({}));

const print = (externalId: string, language: string, setName: string, collectorNumber: string): CatalogPrinting => ({
  game: 'magic', externalId, language, setName, collectorNumber, name: "Trostani, Selesnya's Voice", nameEn: "Trostani, Selesnya's Voice", nameIt: 'Trostani, Voce di Selesnya',
});
const printings = [print('promo', 'en', 'Return to Ravnica Promos', '206s'), print('en', 'en', 'Return to Ravnica', '206'), print('it', 'it', 'Return to Ravnica', '206')];
const provider = { search: async () => [printings[0]], getPrintings: async () => printings } as unknown as CardCatalogProvider;
const saved = (extra: Partial<BinderCard>) => ({ game: 'magic', name: 'Trostani, Voce di Selesnya', nameEn: null, nameIt: null, externalId: null, source: null, setName: 'Return to Ravnica', collectorNumber: '206', rarity: null, language: null, ...extra }) as BinderCard;

describe('cards saved without their catalog id', () => {
  it('are found by name, set and number, in the language of the name', async () => {
    expect((await findPrinting(saved({}), provider))?.externalId).toBe('it');
    expect((await findPrinting(saved({ name: "Trostani, Selesnya's Voice" }), provider))?.externalId).toBe('en');
    expect((await findPrinting(saved({ language: 'en' }), provider))?.externalId).toBe('en');
  });
  it('stay as written when something does not agree', async () => {
    for (const extra of [{ name: 'Trostani' }, { setName: 'Altro set' }, { setName: null }, { collectorNumber: '207' }, { collectorNumber: null }]) expect(await findPrinting(saved(extra), provider)).toBeNull();
  });
});
