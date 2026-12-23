import { beforeEach, describe, expect, it, jest } from '@jest/globals';

const mockStore = new Map<string, string>();
jest.mock('expo-sqlite/kv-store', () => ({ __esModule: true, default: {
  getItem: async (key: string) => mockStore.get(key) ?? null, setItem: async (key: string, value: string) => { mockStore.set(key, value); }, removeItem: async (key: string) => { mockStore.delete(key); },
} }));

/** A fresh copy of the module, as after a restart of the app. */
const start = () => { jest.resetModules(); return jest.requireActual<typeof import('../catalog/cache')>('../catalog/cache'); };
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('catalogs kept on the phone', () => {
  beforeEach(() => { mockStore.clear(); });
  const saveOld = async () => { await start().cachedKeep('c', async () => 'old', -1); };

  it('uses the old copy when the source does not answer', async () => {
    await saveOld();
    expect(await start().cachedKeep('c', async () => { throw new Error('offline'); })).toBe('old');
    await expect(start().cachedKeep('other', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  });
  it('renews an old copy before using it, or after when asked', async () => {
    await saveOld();
    expect(await start().cachedKeep('c', async () => 'new')).toBe('new');
    await saveOld();
    mockStore.set('catalog:keep:c', JSON.stringify({ expiresAt: 0, data: 'old' }));
    expect(await start().cachedKeep('c', async () => 'newer', 60000, true)).toBe('old');
    await tick();
    expect(await start().cachedKeep('c', async () => 'unused', 60000, true)).toBe('newer');
  });
});

describe('one entry per card', () => {
  beforeEach(() => { mockStore.clear(); });
  it('keeps the prices already known when the others cannot be read', async () => {
    const { cachedEach } = start();
    const offline = async () => { throw new Error('offline'); };
    await cachedEach('p', ['a'], async () => ({ a: 1 }));
    expect(await cachedEach('p', ['a', 'b'], offline)).toEqual({ a: 1 });
    // "b" was not written down as having no price.
    expect(await cachedEach('p', ['a', 'b'], async () => ({ b: 2 }))).toEqual({ a: 1, b: 2 });
    await expect(cachedEach('p', ['c'], offline)).rejects.toThrow('offline');
  });
});
