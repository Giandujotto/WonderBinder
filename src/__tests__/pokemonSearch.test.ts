import { describe, expect, it, jest } from '@jest/globals';
import { pokemonProvider } from '../catalog/pokemon';

jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined, removeItem: async () => undefined } }));

describe('Pokémon search', () => {
  it('keeps "Charizard EX" and "Charizard ex" apart and joins the two languages', async () => {
    const lists: Record<string, unknown[]> = {
      it: [{ id: 'xy2-11', localId: '11', name: 'Charizard EX', image: 'a' }, { id: 'sv03.5-006', localId: '006', name: 'Charizard-ex', image: 'b' }],
      en: [{ id: 'sv03.5-006', localId: '006', name: 'Charizard ex', image: 'c' }, { id: 'xy2-11', localId: '11', name: 'Charizard EX', image: 'd' }],
    };
    globalThis.fetch = (async (url: string) => {
      const [, lang, path] = String(url).match(/v2\/(it|en)\/(\w+)/) ?? [];
      const body = path === 'cards' ? lists[lang] : [];
      return { ok: true, status: 200, json: async () => body };
    }) as unknown as typeof fetch;
    const found = await pokemonProvider.search('charizard ex');
    expect(found.map((card) => [card.name, card.nameEn]).sort()).toEqual([['Charizard EX', 'Charizard EX'], ['Charizard-ex', 'Charizard ex']]);
  });
});
