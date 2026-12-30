import { beforeEach, expect, it, jest } from '@jest/globals';
import type { BinderCard } from '../db/cards';

const mockStore = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {
  getItem: async (key: string) => mockStore.get(key) ?? null,
  setItem: async (key: string, value: string) => { mockStore.set(key, value); },
  getAllKeys: async () => [...mockStore.keys()],
  multiRemove: async (keys: string[]) => { keys.forEach((key) => mockStore.delete(key)); },
} }));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 'token' }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('../catalog/cardmarket', () => ({ getCardmarketPrices: async () => ({}), onePieceMatches: async () => new Map(), magicLinks: async (cards: { id: number }[]) => new Map(cards.map((item) => [item.id, { englishId: `english-${item.id}`, marketId: 9000 + item.id }])) }));
jest.mock('../catalog/lorcana', () => ({ loadLorcana: async () => null }));

const card = (id: number, overrides: Partial<BinderCard> = {}): BinderCard => ({
  id, game: 'yugioh', name: 'Terrori Dopo le Radici', nameEn: 'Terrors of the Afterroot', nameIt: null, externalId: null, source: 'yugioh',
  language: 'it', setName: '2025 Mega-Pack Tin', collectorNumber: 'MP25-325', rarity: 'Common', colors: [], typeLine: null,
  quantity: 1, condition: 'Near Mint', foil: false, purchasePrice: null, imageUri: null, createdAt: '', ...overrides,
} as BinderCard);
const offer = (blueprintId: number, cents: number) => ({ blueprint_id: blueprintId, price: { cents }, properties_hash: { condition: 'Near Mint', yugioh_language: 'it' } });

const expansions = [
  { id: 1, game_id: 4, name: '2025 Mega-Tin Mega Pack' },
  { id: 2, game_id: 1, name: 'Aetherdrift' },
  { id: 3, game_id: 1, name: 'Aetherdrift Collectors' },
  { id: 5, game_id: 1, name: 'Core Set 2021' },
  { id: 6, game_id: 1, name: 'Buy a Box' },
  ...Array.from({ length: 40 }, (_, index) => ({ id: 100 + index, game_id: 4, name: `Set number ${index}` })),
];
const blueprints: Record<string, unknown[]> = {
  1: [{ id: 11, name: 'Terrors of the Afterroot', fixed_properties: { collector_number: 'MP25-EN325' } }, { id: 12, name: 'Another', fixed_properties: { collector_number: 'MP25-EN001' } },
    ...Array.from({ length: 20 }, (_, index) => ({ id: 1000 + index, name: `Card ${index}` }))],
  2: [{ id: 21, name: 'Ketramose', scryfall_id: 'normal', fixed_properties: { collector_number: '1' } }],
  5: [{ id: 51, name: 'Another card' }],
  6: [{ id: 61, name: 'Rin and Seri', scryfall_id: 'english-1' }, { id: 62, name: 'Godzilla, King of the Monsters', card_market_ids: [9002] }],
  3: [{ id: 31, name: 'Ketramose', scryfall_id: 'borderless', fixed_properties: { collector_number: '301' } }],
};
for (let index = 0; index < 40; index++) blueprints[100 + index] = [{ id: 5000 + index, name: `Single ${index}` }];
let requests: string[] = [];
let broken: RegExp | null = null;
beforeEach(() => {
  jest.resetModules();
  mockStore.clear();
  requests = [];
  broken = null;
  globalThis.fetch = jest.fn(async (url: string) => {
    const path = url.split('/api/v2/')[1];
    requests.push(path);
    const query = new URLSearchParams(path.split('?')[1]);
    const id = Number(query.get('blueprint_id') ?? query.get('expansion_id'));
    const body = path === 'games' ? { array: [{ id: 1, name: 'Magic' }, { id: 4, name: 'Yu-Gi-Oh!' }] }
      : path === 'expansions' ? expansions
        : path.startsWith('blueprints/') ? blueprints[id]
          : query.has('blueprint_id') ? { [id]: [offer(id, id * 10)] } : Object.fromEntries(blueprints[id].map((item) => [(item as { id: number }).id, [offer((item as { id: number }).id, 500)]]));
    const failed = broken?.test(path);
    return { ok: !failed, status: failed ? 500 : 200, headers: { get: () => null }, json: async () => body };
  }) as unknown as typeof fetch;
});
const load = () => jest.requireActual<typeof import('../catalog/cardtrader')>('../catalog/cardtrader').getCardTraderPrices;

it('finds a card of the 2025 Mega-Pack Tin and asks only for its offers', async () => {
  const { prices } = await load()([card(1)]);
  expect(prices[1]).toEqual({ price: 1.1, exact: true, differences: [] });
  expect(requests).toContain('marketplace/products?blueprint_id=11');
  expect(requests.some((path) => path.includes('products?expansion_id'))).toBe(false);
});

it('reads the whole set only for many cards of it', async () => {
  const cards = Array.from({ length: 20 }, (_, index) => card(index, { nameEn: `Card ${index}`, collectorNumber: null, rarity: null }));
  const { prices } = await load()(cards);
  expect(Object.values(prices).every((match) => match?.price === 5)).toBe(true);
  expect(requests.filter((path) => path.startsWith('marketplace/'))).toEqual(['marketplace/products?expansion_id=1']);
});

it('looks for a borderless Magic card among the collector cards', async () => {
  const magic = { game: 'magic', source: 'scryfall', setName: 'Aetherdrift', name: 'Ketramose', nameEn: 'Ketramose', rarity: null } as Partial<BinderCard>;
  const { prices } = await load()([card(1, { ...magic, externalId: 'normal', collectorNumber: '1' }), card(2, { ...magic, externalId: 'borderless', collectorNumber: '301' }), card(3, { ...magic, externalId: 'unknown', collectorNumber: '999' })]);
  expect([prices[1]?.price, prices[2]?.price, prices[3]?.price]).toEqual([2.1, 3.1, 2.1]);
});

it('shows prices as they arrive and shares the requests of a search started again', async () => {
  const cards = Array.from({ length: 40 }, (_, index) => card(index, { nameEn: `Single ${index}`, setName: `Set number ${index}`, collectorNumber: null, rarity: null }));
  const seen: number[] = [];
  let active = true;
  const get = load();
  const first = get(cards, (known) => seen.push(Object.keys(known).length), () => active);
  await new Promise((resolve) => setTimeout(resolve, 900));
  active = false;
  const { prices } = await get(cards);
  await first;
  expect(Object.values(prices).every((match) => match !== null)).toBe(true);
  expect(seen[0]).toBe(0);
  expect(seen.some((count) => count > 0 && count < 40)).toBe(true);
  // Nothing asked twice.
  expect(new Set(requests).size).toBe(requests.length);
}, 20000);

it('uses saved prices for a day, then shows the old one while it asks again', async () => {
  await load()([card(1)]);
  requests = [];
  const now = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 20 * 3600e3);
  expect((await load()([card(1)])).prices[1]?.price).toBe(1.1);
  expect(requests).toEqual([]);
  clock.mockReturnValue(now + 30 * 3600e3);
  const seen: (number | undefined)[] = [];
  await load()([card(1)], (known) => seen.push(known[1]?.price));
  expect(seen[0]).toBe(1.1);
  expect(requests).toContain('marketplace/products?blueprint_id=11');
  // The list of the set is still the saved one.
  expect(requests.some((path) => path.startsWith('blueprints/'))).toBe(false);
  clock.mockRestore();
});

it('does not remember a failed request as "no price"', async () => {
  broken = /marketplace/;
  expect((await load()([card(1)])).prices[1]).toBeNull();
  broken = null;
  expect((await load()([card(1)])).prices[1]?.price).toBe(1.1);
});

it('asks again by hand before the day is over, keeping the old price when it fails', async () => {
  const renewal = () => ({ maxAge: 600e3, asked: 0, failed: 0 });
  await load()([card(1)]);
  const now = Date.now();
  requests = [];
  const recent = renewal();
  await load()([card(1)], undefined, undefined, recent);
  expect([recent, requests]).toEqual([{ maxAge: 600e3, asked: 0, failed: 0 }, []]);
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 3600e3);
  broken = /marketplace/;
  const failed = renewal();
  expect((await load()([card(1)], undefined, undefined, failed)).prices[1]?.price).toBe(1.1);
  expect(failed).toMatchObject({ asked: 1, failed: 1 });
  broken = null;
  requests = [];
  const done = renewal();
  // A set CardTrader does not have is not a failure.
  await load()([card(1), card(2, { setName: 'Unknown to them' })], undefined, undefined, done);
  expect(done).toMatchObject({ asked: 2, failed: 0 });
  expect(requests).toContain('marketplace/products?blueprint_id=11');
  clock.mockRestore();
});

it('finds Italian Buy a Box promos from the English printing or the Cardmarket product', async () => {
  const magic = { game: 'magic', source: 'scryfall', setName: 'Core Set 2021', rarity: null } as Partial<BinderCard>;
  const { prices } = await load()([
    card(1, { ...magic, name: 'Rin e Seri, Inseparabili', nameEn: 'Rin and Seri, Inseparable', externalId: 'italian-1', collectorNumber: '278' }),
    card(2, { ...magic, name: 'Zilortha, Incarnazione della Forza', nameEn: 'Zilortha, Strength Incarnate', externalId: 'italian-2', collectorNumber: '275' }),
  ]);
  expect([prices[1]?.price, prices[2]?.price]).toEqual([6.1, 6.2]);
});
