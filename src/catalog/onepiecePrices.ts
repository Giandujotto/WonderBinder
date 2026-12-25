import { isAlternateLabel, isDonName } from './onepieceVersions';
import type { CatalogPrinting } from './types';

/** A product of Cardmarket's public list: [product number, name, expansion number]. */
export type MarketProduct = [id: number, name: string, expansion: number];
export type MarketMatch = { idProduct: number; certain: boolean };

/** Cardmarket's expansion with the DON!! cards of double packs and events. */
export const PROMO_DONS = 5244;

type OwnedCard = { externalId: string | null; setName: string | null };

/** The catalog printing of a saved card. Ids can be shared by printings of different sets: the set must agree. */
export function printingOf(card: OwnedCard, byId: ReadonlyMap<string, CatalogPrinting>): CatalogPrinting | undefined {
  const printing = card.externalId ? byId.get(card.externalId) : undefined;
  if (!printing) return undefined;
  return !card.setName || !printing.setName || card.setName === printing.setName ? printing : undefined;
}

const CODE = /\(((?:OP|ST|EB|PRB)\d{2}|P)-(\d{3})\)/;
/** Set of a printing as written in card codes: "OP-14", "OP14-EB04" and "OP14" are all "OP14". */
const setKey = (setCode: string | undefined) => (setCode ?? '').toUpperCase().replace(/^([A-Z]+)-(?=\d)/, '$1').split('-')[0];

const FOREIGN = /\((?:non-english|asia|japanese|pre-errata)/i;
const MAIN_PRODUCT = /\bbooster(?: box)?(?: case.*)?$|^(?:starter|ultra|ultimate) deck\b/i;

/**
 * Cardmarket's English expansion of each set ("OP01" → 5229). The lists give no expansion names: the
 * sealed products tell which ones are English boosters and decks, the codes of the cards which set.
 */
export function englishExpansions(singles: MarketProduct[], sealed: MarketProduct[]): Map<string, number> {
  const names = new Map<number, string[]>();
  for (const [, name, expansion] of sealed) names.set(expansion, [...(names.get(expansion) ?? []), name]);
  const english = new Set([...names].filter(([, list]) => !list.some((name) => FOREIGN.test(name)) && list.some((name) => MAIN_PRODUCT.test(name))).map(([id]) => id));
  const counts = new Map<string, Map<number, number>>();
  const sizes = new Map<number, number>();
  for (const [, , expansion] of singles) sizes.set(expansion, (sizes.get(expansion) ?? 0) + 1);
  for (const [, name, expansion] of singles) {
    const set = english.has(expansion) ? name.match(CODE)?.[1] : undefined;
    if (!set || set === 'P') continue;
    const bySet = counts.get(set) ?? new Map<number, number>();
    bySet.set(expansion, (bySet.get(expansion) ?? 0) + 1);
    counts.set(set, bySet);
  }
  // A small deck can be reprinted whole in a big booster: there it is a smaller part.
  const share = (set: string, [expansion, count]: [number, number]) => (set.startsWith('ST') ? count / (sizes.get(expansion) ?? 1) : count);
  return new Map([...counts].map(([set, bySet]) => [set, [...bySet].sort((a, b) => share(set, b) - share(set, a))[0][0]]));
}

/** Farther than this from what the version is worth elsewhere, a product is another version. */
const TOO_FAR = Math.log(6);
/** Neighbouring versions at least this far apart in price cannot be mistaken for each other. */
const CLEARLY_APART = 2.5;

/**
 * Pairs versions and products, both from the cheapest, leaving out the ones that fit worst. The US
 * price is only the yardstick that says which version is which: it is never shown.
 */
export function pairByPrice(worth: number[], prices: number[]): ([number, number])[] {
  const cost = (i: number, j: number) => Math.abs(Math.log(prices[j] / worth[i]));
  const skip = 2 * TOO_FAR;
  const best: { total: number; pairs: [number, number][] }[][] = [];
  for (let i = 0; i <= worth.length; i += 1) {
    best.push([]);
    for (let j = 0; j <= prices.length; j += 1) {
      if (!i || !j) { best[i].push({ total: (i + j) * skip, pairs: [] }); continue; }
      const both = best[i - 1][j - 1];
      const options = [
        { total: both.total + cost(i - 1, j - 1), pairs: [...both.pairs, [i - 1, j - 1] as [number, number]] },
        { total: best[i - 1][j].total + skip, pairs: best[i - 1][j].pairs },
        { total: best[i][j - 1].total + skip, pairs: best[i][j - 1].pairs },
      ];
      best[i].push(options.sort((a, b) => a.total - b.total)[0]);
    }
  }
  return best[worth.length][prices.length].pairs.filter(([i, j]) => cost(i, j) <= TOO_FAR);
}

const apart = (values: number[]) => values.every((value, index) => index === 0 || value >= values[index - 1] * CLEARLY_APART);

function matchVersions(cards: CatalogPrinting[], products: number[], priceOf: (id: number) => number | null, result: Map<string, MarketMatch>) {
  if (cards.length === 1 && products.length === 1) {
    result.set(cards[0].externalId, { idProduct: products[0], certain: true });
    return;
  }
  const priced = products.filter((id) => priceOf(id)).sort((a, b) => priceOf(a)! - priceOf(b)!);
  const known = cards.filter((card) => card.marketUsd).sort((a, b) => a.marketUsd! - b.marketUsd!);
  if (!priced.length || !known.length) return;
  const worth = known.map((card) => card.marketUsd!);
  const prices = priced.map((id) => priceOf(id)!);
  const pairs = pairByPrice(worth, prices);
  const certain = pairs.length === cards.length && cards.length === products.length && known.length === cards.length && priced.length === products.length && apart(worth) && apart(prices);
  for (const [i, j] of pairs) result.set(known[i].externalId, { idProduct: priced[j], certain });
  // For cards worth cents the ratio says little: the ordinary card is the cheapest product of its set.
  if (!isAlternateLabel(known[0].finishLabel) && !pairs.some(([i, j]) => i === 0 || j === 0)) {
    result.set(known[0].externalId, { idProduct: priced[0], certain: false });
  }
}

const words = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2);
const donTag = (name: string) => name.match(/\(([^()]*)\)/)?.[1] ?? '';

/** DON!! cards of a set: by artwork, then ordinary the cheapest and Gold the dearest. */
function matchDons(cards: CatalogPrinting[], products: MarketProduct[], priceOf: (id: number) => number | null, result: Map<string, MarketMatch>) {
  const tags = [...new Set(products.map(([, name]) => donTag(name)))];
  const artworks = [...new Set(cards.map((card) => card.nameEn ?? card.name))];
  for (const artwork of artworks) {
    const wanted = words(donTag(artwork));
    const found = tags.length === 1 && artworks.length === 1 ? tags : tags.filter((tag) => words(tag).some((word) => wanted.includes(word)));
    if (found.length !== 1) continue;
    const ids = products.filter(([id, name]) => donTag(name) === found[0] && priceOf(id)).map(([id]) => id).sort((a, b) => priceOf(a)! - priceOf(b)!);
    const versions = cards.filter((card) => (card.nameEn ?? card.name) === artwork);
    const gold = versions.filter((card) => /gold/i.test(card.finishLabel ?? ''));
    const plain = versions.filter((card) => !gold.includes(card));
    if (plain.length === 1 && ids.length) result.set(plain[0].externalId, { idProduct: ids[0], certain: ids.length === versions.length });
    if (gold.length === 1 && ids.length > 1) result.set(gold[0].externalId, { idProduct: ids[ids.length - 1], certain: true });
  }
}

/** Double packs: "(Buggy) (Double Pack Set Vol. 6)" here, "(DP06 Buggy)" there. */
function matchDoublePack(card: CatalogPrinting, products: MarketProduct[], result: Map<string, MarketMatch>) {
  const volume = Number(card.name.match(/double pack set vol(?:ume|\.)\s*(\d+)/i)?.[1]);
  const inPack = products.filter(([, name]) => Number(name.match(/\bDP(\d+)/)?.[1] ?? name.match(/\((?:.*\s)DP(\d+)\)/)?.[1]) === volume);
  const wanted = words(card.name.replace(/\(double pack[^)]*\)/i, ''));
  const found = inPack.filter(([, name]) => words(donTag(name)).some((word) => wanted.includes(word)));
  if (found.length === 1) result.set(card.externalId, { idProduct: found[0][0], certain: true });
}

/** Cardmarket's product of each printing it can be told for. Promos have no expansion of their own: left out. */
export function onePieceProducts(printings: CatalogPrinting[], singles: MarketProduct[], expansions: Map<string, number>, priceOf: (id: number) => number | null): Map<string, MarketMatch> {
  const listed = new Map<string, number[]>();
  const dons = new Map<number, MarketProduct[]>();
  for (const product of singles) {
    const [id, name, expansion] = product;
    if (isDonName(name)) { dons.set(expansion, [...(dons.get(expansion) ?? []), product]); continue; }
    const code = name.match(CODE);
    if (code) { const key = `${expansion}:${code[1]}-${code[2]}`; listed.set(key, [...(listed.get(key) ?? []), id]); }
  }
  const result = new Map<string, MarketMatch>();
  const groups = new Map<string, CatalogPrinting[]>();
  // The plain DON!! of the decks: Cardmarket has a few alike, the cheapest is the common one.
  const plainDon = (dons.get(PROMO_DONS) ?? []).filter(([id, name]) => !donTag(name) && priceOf(id)).map(([id]) => id).sort((a, b) => priceOf(a)! - priceOf(b)!)[0];
  for (const printing of printings) {
    if (plainDon && printing.name === 'DON!!' && printing.setId === 'promo') { result.set(printing.externalId, { idProduct: plainDon, certain: false }); continue; }
    const expansion = printing.setId === 'promo' ? undefined : expansions.get(setKey(printing.setCode));
    if (expansion === undefined) continue;
    // Double packs are sold with the set but listed among the promos.
    if (/double pack/i.test(printing.name)) { matchDoublePack(printing, dons.get(PROMO_DONS) ?? [], result); continue; }
    if (/special don/i.test(printing.name)) continue;
    const key = `${expansion}:${printing.collectorNumber ?? 'DON'}`;
    groups.set(key, [...(groups.get(key) ?? []), printing]);
  }
  for (const [key, cards] of groups) {
    if (key.endsWith(':DON')) matchDons(cards, dons.get(Number(key.split(':')[0])) ?? [], priceOf, result);
    else matchVersions(cards, listed.get(key) ?? [], priceOf, result);
  }
  return result;
}
