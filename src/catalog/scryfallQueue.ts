import { REQUEST_HEADERS } from '../net';

/**
 * Every request to Scryfall leaves from here, so its limits hold for the whole app: two a second for
 * searches, names and collections, ten a second for the rest. After "too many requests" it locks the
 * app out for 30 seconds: nothing is sent meanwhile.
 */
const SLOW = /\/cards\/(search|named|random|collection)\b/;
const SLOW_GAP = 500;
const GAP = 100;
const LOCKOUT = 30_000;

let lastAt = -Infinity;
let lastSlowAt = -Infinity;
let lockedUntil = 0;
/** One line for each kind of request: a single card does not wait behind a row of searches. */
const lines = { slow: Promise.resolve(), fast: Promise.resolve() };

async function takeTurn(slow: boolean, signal?: AbortSignal | null) {
  const line = slow ? 'slow' : 'fast';
  const before = lines[line];
  let leave = () => {};
  lines[line] = new Promise((resolve) => { leave = resolve; });
  await before;
  try {
    // A search already replaced by a newer one gives its turn away: fetch refuses it by itself.
    while (!signal?.aborted) {
      const wait = Math.max(lastAt + GAP, slow ? lastSlowAt + SLOW_GAP : 0, lockedUntil) - Date.now();
      if (!(wait > 0)) {
        lastAt = Date.now();
        if (slow) lastSlowAt = lastAt;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(wait, SLOW_GAP)));
    }
  } finally {
    leave();
  }
}

export async function scryfallFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const send = async () => {
    await takeTurn(SLOW.test(url), init.signal);
    const response = await fetch(url, { ...init, headers: { Accept: 'application/json', ...REQUEST_HEADERS, ...(init.headers as Record<string, string> | undefined) } });
    if (response.status === 429) lockedUntil = Date.now() + LOCKOUT;
    return response;
  };
  const response = await send();
  return response.status === 429 ? send() : response;
}
