/** Recognition of Pokémon, Lorcana and Riftbound cards from the text read on them. */
import { normalizeText } from '../catalog/cache';
import { lorcanaByCode, lorcanaByName, lorcanaByNumber, lorcanaPrinting } from '../catalog/lorcana';
import { pokemonInSet, pokemonProvider, pokemonSets, type PokemonLanguage } from '../catalog/pokemon';
import type { PokemonSet } from '../catalog/pokemonSets';
import { riftByCode, riftByName, riftSetCodes } from '../catalog/riftbound';
import type { CatalogCard } from '../catalog/types';
import { nameWritten, pokemonBaseName, readLorcanaCode, readPokemonCodes, readRiftCode, type PokemonCode } from './codes';
import type { ScanResult } from './identify';
import type { OcrLine } from './ocr';

// --- Pokémon ---------------------------------------------------------------------------------------

/** Promo numbers that carry their own letters, and the set they belong to. */
const PROMO_SETS: Record<string, string> = { SWSH: 'swshp', SM: 'smp', XY: 'xyp', BW: 'bwp', HGSS: 'hgssp', DP: 'dpp' };
/** Set codes are printed on the cards since Scarlet & Violet. */
const PRINTED_CODES_FROM = '2023-03';
const OWN_LANGUAGES = ['it', 'en', 'fr', 'de', 'es', 'pt'];
/** Small decks and gadgets that share their total with real sets: only when nothing else has the card. */
const isMinor = (set: PokemonSet) => /^(tk-|\d{4}|jumbo|miscp|sp$|wp$|bog|mfb|fut)/.test(set.id);

/** The sets a code can belong to. */
export function pokemonSetsFor(code: PokemonCode, sets: readonly PokemonSet[]): PokemonSet[] {
  if (code.total === undefined && !code.set) return sets.filter((set) => set.id === PROMO_SETS[code.prefix]);
  const special = (set: PokemonSet) => (code.prefix ? set.prefixes.includes(code.prefix) : true);
  if (code.set) {
    const own = sets.filter((set) => set.code === code.set && special(set));
    // Two sets can share a code ("CEL", "30C"): the total tells them apart.
    const exact = own.filter((set) => set.official === code.total);
    if (code.total === undefined || exact.length) return exact.length ? exact : own;
    // The total disagrees with the set: one of the two was misread, so both are tried.
    return [...own, ...sets.filter((set) => set.official === code.total && special(set))];
  }
  // "RC5/RC25": the total of special numbers is not the set's, their letters are enough.
  const same = sets.filter((set) => (code.prefix ? special(set) : set.official === code.total));
  return [...same.filter((set) => !isMinor(set)), ...same.filter(isMinor)];
}

async function identifyPokemon(lines: OcrLine[], name: string): Promise<ScanResult> {
  const sets = await pokemonSets();
  const codes = readPokemonCodes(lines, new Set(sets.filter((set) => set.released >= PRINTED_CODES_FROM && set.code.length === 3).map((set) => set.code)));
  let unnamed: ScanResult | null = null;
  for (const code of codes.slice(0, 3)) {
    const language = OWN_LANGUAGES.includes(code.language ?? '') ? code.language as PokemonLanguage : undefined;
    const candidates = pokemonSetsFor(code, sets).slice(0, 20);
    const found = (await Promise.all(candidates.map(async (set) => {
      const match = await pokemonInSet(set, code.number, language).catch(() => null);
      return match && { ...match, set, named: nameWritten(match.names.flatMap((item) => [item, pokemonBaseName(item)]), lines) };
    }))).filter((item): item is NonNullable<typeof item> => Boolean(item));
    const card = (item: (typeof found)[number], extra: { confirm: boolean; checkVersion?: boolean }): ScanResult => ({
      kind: 'card', card: item.card, via: 'code', language: code.language, ...extra,
    });
    const named = found.filter((item) => item.named);
    if (named.length) {
      const exact = named.find((item) => code.set && item.set.code === code.set && (code.total === undefined || item.set.official === code.total));
      // Set code, number and name agree: sure at first sight.
      if (exact) return card(exact, { confirm: false });
      const real = named.filter((item) => !isMinor(item.set));
      const choice = real.length ? real : named;
      // The same Pokémon with the same number in two sets of the same size: the user decides.
      return card(choice[0], { confirm: Boolean(code.set) || choice.length > 1, checkVersion: choice.length > 1 || undefined });
    }
    // Name unreadable (holo, glare): a full code is enough, read the same way twice.
    const bySet = found.find((item) => code.set && item.set.code === code.set && (code.total === undefined || item.set.official === code.total));
    if (bySet) unnamed ??= card(bySet, { confirm: true });
    else if (!code.set && found.length === 1) unnamed ??= card(found[0], { confirm: true, checkVersion: true });
  }
  if (unnamed) return unnamed;
  // Only the name: any printing of the Pokémon, to choose in the review.
  if (name.length >= 3) {
    const target = normalizeText(name);
    const found = (await pokemonProvider.search(name).catch(() => []))
      .find((card) => [card.name, card.nameIt, card.nameEn].some((value) => normalizeText(value) === target));
    if (found) return { kind: 'card', card: found, via: 'name', confirm: true };
  }
  return { kind: 'query', query: name };
}

// --- Lorcana ---------------------------------------------------------------------------------------

/** "Elsa - Regina delle Nevi" is printed on two lines: the first part is enough. */
const lorcanaNames = (card: CatalogCard) => [card.name, card.nameEn, card.nameIt].flatMap((value) => (value ? [value, value.split(' - ')[0]] : []));

async function identifyLorcana(lines: OcrLine[], name: string): Promise<ScanResult> {
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const code = readLorcanaCode(line.text);
    if (!code) continue;
    if (code.set) {
      const card = await lorcanaByCode(code.number, code.total, code.set, code.language ?? 'en');
      if (card) return { kind: 'card', card, via: 'code', language: code.language, confirm: !nameWritten(lorcanaNames(card), lines) };
    }
    // Set not read, or not a real one: the name chooses among the cards with that number.
    const entries = await lorcanaByNumber(code.number, code.total);
    const named = entries.map((entry) => lorcanaPrinting(entry, code.language === 'it' ? 'it' : 'en')).filter((card) => nameWritten(lorcanaNames(card), lines));
    if (named.length) return { kind: 'card', card: named[named.length - 1], via: 'code', language: code.language, confirm: true, checkVersion: named.length > 1 || undefined };
  }
  // The full name is on two lines: "ELSA" and "Regina delle nevi".
  const sorted = [...lines].sort((a, b) => a.top - b.top);
  for (let index = 0; index < sorted.length; index += 1) {
    for (const text of [sorted[index + 1] ? `${sorted[index].text} - ${sorted[index + 1].text}` : '', sorted[index].text]) {
      if (normalizeText(text).length < 5) continue;
      const cards = await lorcanaByName(text);
      if (cards.length) return { kind: 'card', card: cards[cards.length - 1], via: 'name', confirm: true };
    }
  }
  return { kind: 'query', query: name };
}

// --- Riftbound -------------------------------------------------------------------------------------

const riftNames = (card: CatalogCard) => (card.nameEn ? [card.nameEn, ...card.nameEn.split(', ')] : []);

async function identifyRiftbound(lines: OcrLine[], name: string): Promise<ScanResult> {
  const sets = await riftSetCodes();
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const code = readRiftCode(line.text, sets);
    if (!code) continue;
    const found = await riftByCode(code.set, code.number, code.mark, code.total);
    if (!found) continue;
    const marked = found.printing.finishLabel !== 'Normale' && code.mark !== '';
    return {
      kind: 'card',
      card: found.printing,
      via: 'code',
      confirm: !nameWritten(riftNames(found.printing), lines),
      // The "a" or "*" after the number is easy to miss: without it the version is to be checked.
      checkVersion: (found.alike > 1 && !marked) || undefined,
    };
  }
  const sorted = [...lines].sort((a, b) => a.top - b.top);
  for (let index = 0; index < sorted.length; index += 1) {
    for (const text of [sorted[index + 1] ? `${sorted[index].text}, ${sorted[index + 1].text}` : '', sorted[index].text]) {
      if (normalizeText(text).length < 4) continue;
      const cards = await riftByName(text);
      if (cards.length) return { kind: 'card', card: cards[0], via: 'name', confirm: true };
    }
  }
  return { kind: 'query', query: name };
}

export const NEW_GAMES = { pokemon: identifyPokemon, lorcana: identifyLorcana, riftbound: identifyRiftbound };

/** Downloads what the scanner needs, before the first card. */
export function prepareScanner(game: string) {
  if (game === 'pokemon') return pokemonSets();
  if (game === 'lorcana') return lorcanaByNumber('1', '204');
  if (game === 'riftbound') return riftSetCodes();
  return Promise.resolve();
}
