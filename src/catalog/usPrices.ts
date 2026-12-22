import { cached, readCached, writeCached } from './cache';
import type { CatalogPrinting } from './types';

const DAY = 24 * 60 * 60 * 1000;
const LAST_RATE = 'fx:usd-eur:last';
/** Older prices show their date. */
const RECENT_DAYS = 30;

/** Euros for one dollar, from the European Central Bank's daily rates. Offline: the last one known, or null. */
export async function dollarsToEuros(): Promise<number | null> {
  try {
    return await cached('fx:usd-eur', async () => {
      const response = await fetch('https://api.frankfurter.dev/v1/latest?base=USD&symbols=EUR', { headers: { Accept: 'application/json' } });
      if (!response.ok) throw new Error(`Cambio non disponibile (${response.status})`);
      const rate = Number(((await response.json()) as { rates?: { EUR?: number } }).rates?.EUR);
      if (!(rate > 0)) throw new Error('Cambio non valido');
      await writeCached(LAST_RATE, rate, 365 * DAY);
      return rate;
    }, DAY);
  } catch {
    return (await readCached<number>(LAST_RATE))?.data ?? null;
  }
}

type OwnedCard = { externalId: string | null; setName: string | null };

/** The catalog printing of a saved card. Ids can be shared by printings of different sets: the set must agree. */
export function printingOf(card: OwnedCard, byId: ReadonlyMap<string, CatalogPrinting>): CatalogPrinting | undefined {
  const printing = card.externalId ? byId.get(card.externalId) : undefined;
  if (!printing) return undefined;
  return !card.setName || !printing.setName || card.setName === printing.setName ? printing : undefined;
}

/** The US price of a printing in euros, always marked as an estimate. */
export function usEstimate(printing: CatalogPrinting | undefined, rate: number, now = Date.now()): { price: number; note: string } | null {
  if (!printing?.marketUsd) return null;
  const read = printing.marketUsdDate ? Date.parse(printing.marketUsdDate) : NaN;
  const old = Number.isFinite(read) && now - read > RECENT_DAYS * DAY;
  const [year, month, day] = (printing.marketUsdDate ?? '').split('-');
  return { price: Math.round(printing.marketUsd * rate * 100) / 100, note: old ? `stima USA del ${day}/${month}/${year}` : 'stima USA' };
}
