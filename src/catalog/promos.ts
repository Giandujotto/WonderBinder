import type { CatalogPrinting } from './types';

const numberOf = (printing: CatalogPrinting) => printing.collectorNumberLabel ?? printing.collectorNumber ?? '';
/** "228p" and "228s" are promos of number 228. */
const baseNumber = (printing: CatalogPrinting) => numberOf(printing).replace(/[a-z★]+$/i, '');

export const isPromo = (printing: CatalogPrinting) => printing.finishLabel?.includes('Promo') ?? false;

/** The set the card belongs to, also when the printing is its promo: "PNEO" → "NEO". */
function baseSet(printing: CatalogPrinting) {
  return isPromo(printing) ? printing.setCode?.replace(/^P/i, '') : printing.setCode;
}

/**
 * Magic stamped promos of the same card (Scryfall "PNEO 228p" for "NEO 228"): the stamp is the only
 * difference, so they are offered next to the set card instead of hidden in the list of sets.
 */
export function promoVersions(printings: CatalogPrinting[], current: CatalogPrinting | undefined) {
  if (!current) return [];
  const set = baseSet(current)?.toUpperCase();
  const number = baseNumber(current);
  if (!set || !number) return [];
  const seen = new Set<string>();
  return printings
    .filter((p) => p.setCode?.toUpperCase() === `P${set}` && baseNumber(p) === number)
    .map((p) => ({ printing: p, label: p.finishLabel?.split(' · ').find((part) => part.startsWith('Promo')) ?? `Promo ${numberOf(p)}` }))
    .filter((promo) => !seen.has(promo.label) && seen.add(promo.label) !== undefined);
}

/** The ordinary set card a promo comes from, in the given language when there is one. */
export function regularVersion(printings: CatalogPrinting[], current: CatalogPrinting | undefined, language?: string | null) {
  if (!current || !isPromo(current)) return undefined;
  const set = baseSet(current)?.toUpperCase();
  const number = baseNumber(current);
  const candidates = printings.filter((p) => p.setCode?.toUpperCase() === set && baseNumber(p) === number && !isPromo(p));
  return candidates.find((p) => p.language === language) ?? candidates.find((p) => p.language === 'en') ?? candidates[0];
}
