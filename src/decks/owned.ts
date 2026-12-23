/** What of a deck is in the binder. Any printing of a card counts, whichever the deck lists. */

/**
 * Copies available for each entry: first its own printing, then what is left of the others.
 * `owned` is the number of copies of each identity in the binder.
 */
export function allocateOwned<T extends { key: string; identity: string; copies: number; ownPrinting: number }>(entries: T[], owned: ReadonlyMap<string, number>): Map<string, number> {
  const left = new Map(owned);
  const result = new Map<string, number>();
  const take = (entry: T, wanted: number) => {
    const taken = Math.max(0, Math.min(wanted, left.get(entry.identity) ?? 0));
    left.set(entry.identity, (left.get(entry.identity) ?? 0) - taken);
    result.set(entry.key, (result.get(entry.key) ?? 0) + taken);
  };
  // The same printing can be in two sections: its copies are shared too.
  const printings = new Map<string, number>();
  for (const entry of entries) {
    const printing = entry.key.split('@')[0];
    const remaining = printings.get(printing) ?? entry.ownPrinting;
    const own = Math.min(entry.copies, remaining);
    printings.set(printing, remaining - own);
    take(entry, own);
  }
  for (const entry of entries) take(entry, entry.copies - (result.get(entry.key) ?? 0));
  return result;
}

/** Copies in the binder by identity. */
export function ownedByIdentity(cards: { identity: string; quantity: number }[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const card of cards) result.set(card.identity, (result.get(card.identity) ?? 0) + card.quantity);
  return result;
}
