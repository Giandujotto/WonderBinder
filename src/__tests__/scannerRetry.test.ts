import { expect, it, jest } from '@jest/globals';
import { identifyCard } from '../scanner/identify';

const mockCalls: string[] = [];
let mockOnline = false;
const mockCard = { game: 'magic', externalId: 'bolt', name: 'Lightning Bolt', nameEn: 'Lightning Bolt', setCode: 'LEA' };
jest.mock('../catalog/scryfall', () => ({
  scryfallSetCodes: async () => ['LEA'],
  scryfallPrinting: async () => null,
  scryfallFuzzyName: async (name: string) => { mockCalls.push(name); if (!mockOnline) throw new Error('offline'); return mockCard; },
  scryfallProvider: { getPrintings: async () => [] },
}));
jest.mock('expo-sqlite', () => ({}));
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: { getItem: async () => null, setItem: async () => undefined } }));
jest.mock('../catalog/yugiohIndex', () => ({}));

const read = () => identifyCard({} as never, 'magic', { lines: [{ text: 'Lightning Bolt', top: 0, left: 0, height: 20 }] } as never);

it('finds a card again once the connection is back, and asks for it only once', async () => {
  expect((await read()).kind).toBe('query');
  mockOnline = true;
  expect((await read()).kind).toBe('card');
  expect((await read()).kind).toBe('card');
  expect(mockCalls).toHaveLength(2);
});
