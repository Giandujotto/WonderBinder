/**
 * Choosing the CardTrader offer closest to an owned copy. Pure functions, without network or storage,
 * so they can be tested on their own.
 */
import type { BinderCard } from '../db/cards';
import { hasFinish } from './versions';

type ApiRecord = Record<string, unknown>;

export function normalize(value: unknown): string {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Comparable collector number: "MAMS-IT040" and "MAMS-EN040" are the same card in two languages,
 * "025/165" is "25".
 */
export function numberKey(value: unknown): string {
  const text = String(value ?? '').split('/')[0].replace(/-([A-Za-z]{1,2})(?=\d)/, '-');
  return normalize(text).replace(/^0+/, '');
}

/** Scryfall keeps tokens in a set of their own ("Dominaria Tokens"); CardTrader in the set itself. */
export const isTokenSet = (setName: string | null) => /\sTokens$/i.test(setName ?? '');

/** Token number: "T15", "T 4/15" and "015" are all "15". */
export function tokenNumberKey(value: unknown): string {
  return numberKey(String(value ?? '').replace(/^\s*T\s*(?=\d)/i, ''));
}

/** The words of a name whatever their order: "The Dark Emperor Structure Deck" is "Structure Deck: The Dark Emperor" there. */
const wordKey = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && word !== 'the').sort().join(' ');

/** Expansions whose whole name is a common word of other sets: "Crimson Vow Commander" is not "Commander". */
const GENERIC = new Set(['commander', 'legends']);

/** CardTrader's expansion for a set name from our catalogs, among those of the same game. */
export function findExpansion<T extends { name?: unknown; code?: unknown }>(expansions: T[], cardSet: string): T | undefined {
  const plain = cardSet.replace(/\sTokens$/i, '');
  // "Marvel Super Heroes Commander" is "Commander: Marvel Super Heroes" on CardTrader.
  const commander = plain.match(/^(.+)\sCommander$/i);
  const names = [normalize(cardSet), normalize(plain), ...(commander ? [normalize(`Commander ${commander[1]}`)] : [])];
  // Exact name or code first: "Dominaria" must not land on "Dominaria United".
  for (const name of names) {
    const exact = expansions.find((item) => normalize(item.name) === name || normalize(item.code) === name);
    if (exact) return exact;
  }
  const words = wordKey(plain);
  const reordered = words.includes(' ') ? expansions.find((item) => wordKey(item.name) === words) : undefined;
  if (reordered) return reordered;
  const setName = normalize(plain);
  if (setName.length < 5) return undefined;
  const distance = (item: T) => Math.abs(normalize(item.name).length - setName.length);
  return expansions
    .filter((item) => !GENERIC.has(normalize(item.name)) && normalize(item.name) && (normalize(item.name).includes(setName) || setName.includes(normalize(item.name))))
    .sort((a, b) => distance(a) - distance(b))[0];
}

function productPrice(product: ApiRecord): number | null {
  const price = product.price;
  if (price && typeof price === 'object') {
    const cents = Number((price as ApiRecord).cents);
    if (Number.isFinite(cents)) return cents / 100;
  }
  const cents = Number(product.price_cents);
  if (Number.isFinite(cents)) return cents / 100;
  const amount = Number(product.price);
  return Number.isFinite(amount) ? amount : null;
}

// --- Closest offer ---------------------------------------------------------------------------

/** CardTrader's condition scale, best first, with the short labels shown in the app. */
const CT_CONDITIONS = ['Mint', 'Near Mint', 'Slightly Played', 'Moderately Played', 'Played', 'Heavily Played', 'Poor'];
const CT_SHORT = ['M', 'NM', 'SP', 'MP', 'PL', 'HP', 'PO'];
/** The app's (Cardmarket-style) conditions mapped onto CardTrader's, step by step. */
const APP_TO_CT: Record<string, number> = {
  Mint: 0, 'Near Mint': 1, Excellent: 2, Good: 3, 'Light Played': 4, Played: 5, Poor: 6,
};

const LANGUAGE_CODES: Record<string, string> = {
  english: 'en', italian: 'it', italiano: 'it', french: 'fr', german: 'de', spanish: 'es', portuguese: 'pt',
  japanese: 'ja', jp: 'ja', korean: 'ko', chinese: 'zh', 'simplified chinese': 'zh', 'traditional chinese': 'zh', russian: 'ru',
};
const LANGUAGE_NAMES: Record<string, string> = {
  en: 'inglese', it: 'italiano', fr: 'francese', de: 'tedesco', es: 'spagnolo', pt: 'portoghese', ja: 'giapponese', ko: 'coreano', zh: 'cinese', ru: 'russo',
};

function languageCode(value: unknown): string | null {
  const text = String(value ?? '').trim().toLowerCase();
  if (!text) return null;
  return LANGUAGE_CODES[text] ?? (text.length === 2 ? text : null);
}

/** Reads language, condition and foil from a product, whatever the game's property names are. */
function productTraits(product: ApiRecord) {
  const properties = (product.properties_hash ?? product.properties ?? {}) as ApiRecord;
  let language: string | null = null;
  let foil = false;
  for (const [key, value] of Object.entries(properties)) {
    if (/language$/.test(key)) language = languageCode(value) ?? language;
    if (/(foil|reverse|holo)$/.test(key) && (value === true || value === 'true')) foil = true;
  }
  const condition = CT_CONDITIONS.indexOf(String(properties.condition ?? ''));
  return { language, foil, condition: condition >= 0 ? condition : null };
}

/** Lexicographic comparison: the first differing criterion decides. */
function isCloser(candidate: number[], current: number[]) {
  const index = candidate.findIndex((value, position) => value !== current[position]);
  return index >= 0 && candidate[index] < current[index];
}

export type PriceMatch = {
  /** Lowest price among the closest offers. */
  price: number;
  /** True when language, condition and finish all match the owned copy. */
  exact: boolean;
  /** What differs from the owned copy, e.g. ["inglese", "SP", "non foil"]. */
  differences: string[];
};

/**
 * Picks the offer closest to the owned copy: same language first, then the nearest condition, then
 * the same finish; English before other languages. Among equally close offers, the cheapest.
 */
export function closestOffer(card: BinderCard, products: ApiRecord[]): PriceMatch | null {
  const wantedLanguage = card.language ?? (card.game === 'onepiece' ? 'en' : null);
  const wantedCondition = APP_TO_CT[card.condition] ?? 1;
  const careAboutFoil = hasFinish(card.game);
  let best: { key: number[]; match: PriceMatch } | null = null;
  for (const product of products) {
    if (product.graded === true) continue;
    const price = productPrice(product);
    if (price === null || price < 0) continue;
    const traits = productTraits(product);
    const languageRank = !wantedLanguage || !traits.language || traits.language === wantedLanguage ? 0 : traits.language === 'en' ? 1 : 2;
    const conditionGap = traits.condition === null ? 1 : Math.abs(traits.condition - wantedCondition);
    const foilGap = careAboutFoil && traits.foil !== card.foil ? 1 : 0;
    const key = [languageRank, conditionGap, foilGap, price];
    const differences = [
      languageRank && traits.language ? LANGUAGE_NAMES[traits.language] ?? traits.language.toUpperCase() : null,
      conditionGap && traits.condition !== null ? CT_SHORT[traits.condition] : null,
      foilGap ? (traits.foil ? 'foil' : 'non foil') : null,
    ].filter((value): value is string => Boolean(value));
    if (!best || isCloser(key, best.key)) {
      best = { key, match: { price, exact: differences.length === 0, differences } };
    }
  }
  return best?.match ?? null;
}

/**
 * True when an offer is far above the Cardmarket trend: often the only copy left for sale, at a price
 * nobody pays. Only for Magic, whose trend refers to the exact printing (Yu-Gi-Oh! has one price for
 * all printings), with the same finish, and not for Japanese copies, which can really cost more.
 */
export function farAboveMarket(card: BinderCard, price: number, market: { price: number | null; note?: string } | null | undefined): boolean {
  if (card.game !== 'magic' || card.language === 'ja' || !market || market.price === null || market.note) return false;
  return price > market.price * 2 && price - market.price >= 5;
}

/** Alternate artwork of a Yu-Gi-Oh! printing, from its id ("passcode:set:rarity:a2"); 1 for the usual one. */
export function artOf(externalId: string | null): number {
  const match = externalId?.match(/:a(\d+)$/);
  return match ? Number(match[1]) : 1;
}

/** Words CardTrader uses for an alternate artwork in a blueprint's name or version. */
const ALTERNATE = /alternate|alt\.?\s*art|\bv\.?\s*[2-9]\b|\(\s*[2-9]\s*\)|\bart\s*[2-9]\b/i;
export function looksAlternate(blueprint: Record<string, unknown> | undefined) {
  if (!blueprint) return false;
  return [blueprint.name, blueprint.version, versionProperty(blueprint.fixed_properties)].some((value) => typeof value === 'string' && ALTERNATE.test(value));
}

function versionProperty(record: unknown): unknown {
  if (!record || typeof record !== 'object') return undefined;
  return Object.entries(record as Record<string, unknown>).find(([key]) => key.endsWith('version'))?.[1];
}
