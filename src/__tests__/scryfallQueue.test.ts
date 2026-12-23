import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

const API = 'https://api.scryfall.com';
let sent: { url: string; at: number }[] = [];
let answers: number[] = [];
let queue: typeof import('../catalog/scryfallQueue');

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  sent = [];
  answers = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.signal?.aborted) throw new Error('aborted');
    sent.push({ url, at: Date.now() });
    const status = answers.shift() ?? 200;
    return { status, ok: status === 200 };
  }) as unknown as typeof fetch;
  queue = jest.requireActual<typeof import('../catalog/scryfallQueue')>('../catalog/scryfallQueue');
});
afterEach(() => { jest.useRealTimers(); });
const gaps = () => sent.slice(1).map((item, index) => item.at - sent[index].at);

describe('requests to Scryfall', () => {
  it('sends searches started together at most twice a second', async () => {
    const all = Promise.all([1, 2, 3, 4].map((n) => queue.scryfallFetch(`${API}/cards/search?q=${n}`)));
    await jest.advanceTimersByTimeAsync(5000);
    await all;
    expect(sent).toHaveLength(4);
    expect(Math.min(...gaps())).toBeGreaterThanOrEqual(500);
  });
  it('does not make a single card wait behind the searches', async () => {
    const all = Promise.all([...[1, 2, 3].map((n) => queue.scryfallFetch(`${API}/cards/search?q=${n}`)), queue.scryfallFetch(`${API}/cards/neo/12/it`)]);
    await jest.advanceTimersByTimeAsync(5000);
    await all;
    expect(sent[1].url).toContain('/neo/12');
    expect(gaps()[0]).toBeGreaterThanOrEqual(100);
  });
  it('stays silent for 30 seconds when told to slow down, then tries again', async () => {
    answers = [429, 200];
    const first = queue.scryfallFetch(`${API}/cards/search?q=a`);
    await jest.advanceTimersByTimeAsync(10);
    const other = queue.scryfallFetch(`${API}/sets`);
    await jest.advanceTimersByTimeAsync(29_000);
    expect(sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(3000);
    expect((await first).status).toBe(200);
    expect((await other).status).toBe(200);
  });
  it('gives away the turn of a search already replaced', async () => {
    const old = new AbortController();
    const first = queue.scryfallFetch(`${API}/cards/search?q=a`);
    const replaced = queue.scryfallFetch(`${API}/cards/search?q=ab`, { signal: old.signal }).catch(() => 'aborted');
    const last = queue.scryfallFetch(`${API}/cards/search?q=abc`);
    old.abort();
    await jest.advanceTimersByTimeAsync(1500);
    expect(await replaced).toBe('aborted');
    await Promise.all([first, last]);
    expect(sent.map((item) => item.url.split('=')[1])).toEqual(['a', 'abc']);
    expect(gaps()[0]).toBeLessThan(600);
  });
});
