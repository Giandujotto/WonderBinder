import type { BinderCard } from '../db/cards';
import { looksAlternate, normalize } from './offers';
import { isAlternateLabel, isDonName, sameDon } from './onepieceVersions';

type ApiRecord = Record<string, unknown>;

/** What our catalogs know of a saved card: its set and Cardmarket's product, which CardTrader lists too. */
export type OnePieceMatch = { setCode?: string; idProduct?: number; certain?: boolean };

const compact = (code: string) => code.toUpperCase().replace(/-(?=\d)/g, '');
const codesIn = (value: string) => [...value.matchAll(/\b(OP|ST|EB|PRB)-?(\d{2})\b/gi)].map((match) => compact(`${match[1]}${match[2]}`));
/** Expansions with the code of a set that are not the set itself. */
const SIDE_SET = /promo|anniversary|tournament/i;

/**
 * CardTrader's expansion of a One Piece set, by code: the names differ ("Starter Deck 17: BLUE Donquixote
 * Doflamingo" is "ST-17: Starter Deck Donquixote Doflamingo" there). Sets sold together ("OP14-EB04")
 * are two expansions there: the number of the card says which.
 */
export function onePieceExpansion<T extends { name?: unknown }>(expansions: T[], setCode: string | undefined, cardNumber: string | null): T | undefined {
  const codes = codesIn((setCode ?? '').replace(/([A-Z]+)-(\d)/gi, '$1$2'));
  const own = codesIn((cardNumber ?? '').split('-')[0])[0];
  const wanted = codes.includes(own) ? own : codes[0];
  if (!wanted) return undefined;
  return expansions.find((item) => {
    const name = String(item.name ?? '').trim();
    return !SIDE_SET.test(name) && /^(OP|ST|EB|PRB)-?\d{2}\b/i.test(name) && codesIn(name)[0] === wanted;
  });
}

/** Our promos are one set; there they are split by where they were given out. */
const PROMO_SET = 'One Piece Promotion Cards';
const PROMO_EXPANSIONS: [RegExp, string][] = [
  [/premium card collection/i, 'Premium Card Collection'],
  [/judge/i, 'Judge Promos'],
  [/winner/i, 'Winner Pack'],
  [/tournament pack/i, 'Tournament Pack'],
  [/treasure cup/i, 'Treasure Cup'],
  [/magazine|jump/i, 'Magazine Promos'],
  [/championship|regional|finalist|\bCS \d/i, 'Championships Promo'],
  [/store|event pack|pirates party|participation|release event|sealed battle|tournament/i, 'Store Tournaments Promos'],
];

/** The expansions that can hold a promo, the likeliest first; empty when the card is not one. */
export function onePiecePromoExpansions<T extends { name?: unknown }>(expansions: T[], card: Pick<BinderCard, 'name' | 'setName'>): T[] {
  if (card.setName !== PROMO_SET) return [];
  const named = (name: string) => expansions.find((item) => normalize(item.name) === normalize(name));
  // The plain DON!! of the starter decks is listed with the first booster.
  const names = card.name === 'DON!!' ? ['OP-01: Romance Dawn']
    : [...PROMO_EXPANSIONS.filter(([test]) => test.test(card.name)).map(([, name]) => name), 'One Piece Promos', 'One Piece Products'];
  return [...new Set(names.map(named))].filter((item): item is NonNullable<typeof item> => item !== undefined) as T[];
}

const promoWords = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !/^(the|of|one|piece|card|cards|promo|promos|vol|ver|version|set)$/.test(word));

/**
 * The one promo that says the same of itself: the same card was given out many times, at very different
 * prices, so no price is better than another promo's.
 */
function samePromo(card: Pick<BinderCard, 'name' | 'nameEn'>, blueprints: ApiRecord[], expansionName: string): ApiRecord[] {
  const plain = card.nameEn ?? '';
  const tag = promoWords(plain && card.name.startsWith(plain) ? card.name.slice(plain.length) : card.name.replace(/^[^(]*/, ''));
  if (!tag.length) return blueprints.length === 1 ? blueprints : [];
  const numbers = tag.filter((word) => /^\d+$/.test(word)).map(Number);
  const scored = blueprints.map((item) => {
    const own = promoWords([item.version, String(item.name ?? '').replace(/^[^(]*/, '')].filter(Boolean).join(' '));
    const ownNumbers = own.filter((word) => /^\d+$/.test(word)).map(Number);
    // "Vol. 4" is not "Vol. 5".
    if (ownNumbers.some((number) => !numbers.includes(number)) || (ownNumbers.length > 0 && numbers.length > ownNumbers.length)) return { item, score: 0 };
    const words = new Set([...own, ...promoWords(expansionName)]);
    return { item, score: tag.filter((word) => words.has(word)).length };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
  return scored.length === 1 || (scored.length > 1 && scored[0].score > scored[1].score) ? [scored[0].item] : [];
}

function numberOf(blueprint: ApiRecord): string {
  const fixed = Object.entries((blueprint.fixed_properties ?? {}) as ApiRecord).find(([key]) => key.endsWith('collector_number'))?.[1];
  return String(fixed ?? blueprint.collector_number ?? '').trim();
}

const versionText = (blueprint: ApiRecord) => [blueprint.name, blueprint.version, ...Object.values((blueprint.fixed_properties ?? {}) as ApiRecord)].filter((value) => typeof value === 'string').join(' ');
/** Versions far dearer than an ordinary alternate art. */
const RARE = [/manga/i, /\bSPR?\b|special/i, /wanted/i];

/**
 * CardTrader's blueprints of a card. Alternate arts have a letter after the number ("OP05-034a"): an
 * alternate art never takes the price of the ordinary card, nor the other way round.
 */
export function onePieceBlueprints(card: Pick<BinderCard, 'name' | 'nameEn' | 'collectorNumber'> & { setName?: string | null }, blueprints: ApiRecord[], match?: OnePieceMatch, expansionName = ''): ApiRecord[] {
  const sold = match?.idProduct === undefined ? []
    : blueprints.filter((item) => Array.isArray(item.card_market_ids) && item.card_market_ids.some((id) => Number(id) === match.idProduct));
  if (sold.length && match?.certain) return sold;
  if (isDonName(card.name)) {
    const same = blueprints.filter((item) => sameDon(`${item.name ?? ''} ${item.version ?? ''}`, card));
    // No number tells DON!! cards apart: no price rather than another artwork's.
    return same.length === 1 ? same : [];
  }
  const wanted = normalize(card.collectorNumber);
  const names = [card.nameEn, card.name].map(normalize).filter(Boolean);
  const found = blueprints.filter((item) => {
    const number = numberOf(item);
    return number ? normalize(number.replace(/(\d)[a-z]+$/i, '$1')) === wanted : names.includes(normalize(item.name));
  });
  const alternate = isAlternateLabel(card.name);
  let kept = found.filter((item) => (/\d[a-z]+$/i.test(numberOf(item)) || looksAlternate(item) || RARE.some((tag) => tag.test(versionText(item)))) === alternate);
  if (alternate) {
    const tag = RARE.find((item) => item.test(card.name));
    // A manga or SP copy needs its own blueprint; an ordinary alternate art must not be one of those.
    kept = kept.filter((item) => (tag ? tag.test(versionText(item)) : !RARE.some((rare) => rare.test(versionText(item)))));
  }
  if (card.setName === PROMO_SET) return samePromo(card, kept, expansionName);
  const both = kept.filter((item) => sold.includes(item));
  return both.length ? both : kept;
}
