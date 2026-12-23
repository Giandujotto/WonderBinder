import type { RiftCard } from './riftbound';

/** A product in Cardmarket's public list of Riftbound singles. */
export type GuideProduct = { idProduct: number; name: string; idExpansion: number };

/** Cardmarket's expansion of each main set. Newer sets use the number the catalog gives, when it has one. */
const EXPANSIONS: Record<string, number> = { OGN: 6286, OGS: 6289, SFD: 6399, UNL: 6491, VEN: 6587 };

const nameKey = (name: string) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
/** Ordinary first, then the versions in the order they are usually worth. */
const rank = (card: RiftCard) => ['Normale', 'Arte alternativa', 'Fuori numerazione', 'Firmata'].indexOf(card.label);

/**
 * Cardmarket's product for each card. The list has names only, the same for every version of a card:
 * a name with one version on both sides is certain. With as many products as versions they are paired
 * by price (a signed copy never costs less than the ordinary one) and marked as an estimate; otherwise
 * only the ordinary version gets a price, the lowest.
 */
export function riftProducts(
  catalog: { all: RiftCard[]; sets: { set_id: string; cardmarket_id?: string | string[] | null }[] },
  products: GuideProduct[],
  priceOf: (idProduct: number) => number | null,
): Map<string, { idProduct: number; certain: boolean }> {
  const byName = new Map<string, GuideProduct[]>();
  for (const product of products) {
    const key = `${product.idExpansion}:${nameKey(product.name)}`;
    byName.set(key, [...(byName.get(key) ?? []), product]);
  }
  const expansionOf = new Map(catalog.sets.map((set) => [set.set_id, EXPANSIONS[set.set_id] ?? (typeof set.cardmarket_id === 'string' ? Number(set.cardmarket_id) : undefined)]));
  const versions = new Map<string, RiftCard[]>();
  for (const card of catalog.all) {
    const key = `${expansionOf.get(card.set) ?? ''}:${nameKey(card.name)}`;
    versions.set(key, [...(versions.get(key) ?? []), card]);
  }
  const result = new Map<string, { idProduct: number; certain: boolean }>();
  for (const [key, cards] of versions) {
    const listed = byName.get(key);
    if (!listed || key.startsWith(':')) continue;
    if (listed.length === 1 && cards.length === 1) {
      result.set(cards[0].id, { idProduct: listed[0].idProduct, certain: true });
      continue;
    }
    const ordered = [...listed].sort((a, b) => (priceOf(a.idProduct) ?? Infinity) - (priceOf(b.idProduct) ?? Infinity));
    const ranked = [...cards].sort((a, b) => rank(a) - rank(b));
    const distinct = new Set(ranked.map(rank)).size === ranked.length && ranked.every((card) => rank(card) >= 0);
    if (listed.length === cards.length && distinct) ranked.forEach((card, index) => result.set(card.id, { idProduct: ordered[index].idProduct, certain: false }));
    else if (ranked[0].label === 'Normale' && priceOf(ordered[0].idProduct) !== null) result.set(ranked[0].id, { idProduct: ordered[0].idProduct, certain: false });
  }
  return result;
}
