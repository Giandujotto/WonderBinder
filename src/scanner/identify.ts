import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { normalizeText } from '../catalog/cache';
import { onepieceProvider } from '../catalog/onepiece';
import { pokemonProvider } from '../catalog/pokemon';
import { scryfallFuzzyName, scryfallPrinting, scryfallSetCodes } from '../catalog/scryfall';
import type { CatalogCard } from '../catalog/types';
import { ensureYugiohIndex, findYugiohPrintBySetNumber, searchYugiohIndex } from '../catalog/yugiohIndex';
import type { OcrLine } from './ocr';
import { collectorNumbers, guessName, nameMatches, readMagicExtraKind, readMagicSetLine, readsAsToken, readOnePieceCode, readYugiohCode } from './codes';

export { guessName } from './codes';

export type ScanResult =
  /** The exact card (and, when a code was read, the exact printing). */
  | {
    kind: 'card';
    card: CatalogCard;
    via: 'code' | 'name';
    /** Language printed on the card, when the code says it (it may differ from the catalog printing). */
    language?: string;
    /** Foil, when the code says it (Magic prints a star instead of the dot). */
    foil?: boolean;
    /** True when the read is not certain: the scanner waits for a second identical read. */
    confirm: boolean;
  }
  /** Nothing certain: the best text to search for, possibly empty. */
  | { kind: 'query'; query: string };

// --- Yu-Gi-Oh!: set number under the artwork, e.g. "MAMS-IT040" or "LOB-005" ---------------

async function identifyYugioh(db: SQLiteDatabase, lines: OcrLine[], name: string): Promise<ScanResult> {
  const hasIndex = await ensureYugiohIndex(db);
  if (hasIndex) {
    for (const line of lines) {
      const code = readYugiohCode(line.text);
      if (!code) continue;
      const found = await findYugiohPrintBySetNumber(db, code.set, code.region, code.number);
      if (found) return { kind: 'card', card: found, via: 'code', language: code.language, confirm: false };
    }
    if (name) {
      const rows = await searchYugiohIndex(db, name, 5);
      const target = normalizeText(name);
      const exact = rows.find((row) => normalizeText(row.nameIt) === target || normalizeText(row.nameEn) === target);
      if (exact) {
        return {
          kind: 'card',
          via: 'name',
          confirm: true,
          card: {
            game: 'yugioh',
            externalId: exact.id,
            name: exact.nameIt ?? exact.nameEn,
            nameEn: exact.nameEn,
            nameIt: exact.nameIt ?? undefined,
            typeLine: exact.typeLine ?? undefined,
            ...(/^\d+$/.test(exact.id)
              ? { imageUrl: `https://images.ygoprodeck.com/images/cards/${exact.id}.jpg`, thumbnailUrl: `https://images.ygoprodeck.com/images/cards_small/${exact.id}.jpg` }
              : {}),
          },
        };
      }
    }
  }
  return { kind: 'query', query: name };
}

// --- Magic: collector number and "DMU • IT" at the bottom left (cards since 2014) ----------

/** Characters OCR swaps inside set codes. */
const LOOKALIKES: Record<string, string> = { O: '0', '0': 'O', I: '1', '1': 'I', S: '5', '5': 'S', B: '8', '8': 'B', Z: '2', '2': 'Z' };

let setCodes: Promise<Set<string> | null> | null = null;
function knownSetCodes() {
  setCodes ??= scryfallSetCodes().then((codes) => (codes.length ? new Set(codes) : null)).catch(() => {
    setCodes = null; // offline: try again on the next read
    return null;
  });
  return setCodes;
}

/**
 * The sets to look the number up in: the code as read (or the closest real one when OCR swapped a
 * look-alike character), then its token set. Tokens and emblems print the main code ("NEO") but
 * Scryfall keeps them apart ("TNEO", numbered 1-19).
 */
async function realSetCodes(read: string): Promise<string[]> {
  const known = await knownSetCodes();
  if (!known) return [read];
  let set: string | null = known.has(read) ? read : null;
  for (let i = 0; !set && i < read.length; i += 1) {
    const swap = LOOKALIKES[read[i]];
    if (swap && known.has(read.slice(0, i) + swap + read.slice(i + 1))) set = read.slice(0, i) + swap + read.slice(i + 1);
  }
  if (!set) return [];
  return known.has(`T${set}`) ? [set, `T${set}`] : [set];
}

/** Lookups already made, so the same card in front of the camera does not call Scryfall again. */
const printingLookups = new Map<string, Promise<CatalogCard | null>>();
function printing(set: string, number: string, lang: string) {
  const key = `${set}/${number}/${lang}`;
  let lookup = printingLookups.get(key);
  if (!lookup) {
    lookup = scryfallPrinting(set, number, lang).catch(() => {
      printingLookups.delete(key);
      return null;
    });
    printingLookups.set(key, lookup);
  }
  return lookup;
}

const nameLookups = new Map<string, Promise<CatalogCard | null>>();
function nameInSet(name: string, set: string) {
  const key = `${set}/${normalizeText(name)}`;
  let lookup = nameLookups.get(key);
  if (!lookup) {
    lookup = scryfallFuzzyName(name, set).catch(() => {
      nameLookups.delete(key);
      return null;
    });
    nameLookups.set(key, lookup);
  }
  return lookup;
}

/**
 * Whether the card's name is among the lines read. The video frame also shows what is around the
 * card, so the top line is not always the name: any line that reads as the name counts.
 */
function nameSeen(card: CatalogCard, lines: OcrLine[], name: string) {
  if (nameMatches(card, name)) return true;
  return lines.some((line) => (line.text.match(/\p{L}/gu)?.length ?? 0) >= 5 && nameMatches(card, line.text));
}

async function identifyMagic(lines: OcrLine[], name: string): Promise<ScanResult> {
  const extra = readMagicExtraKind(lines);
  // Lowest lines first: the code is at the bottom, and the rules text can contain look-alikes.
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const code = readMagicSetLine(line.text);
    if (!code) continue;
    const found = await realSetCodes(code.set);
    const { language, foil } = code;
    // "T" or "E" after the number, or a "Pedina"/"Emblema" type line: the token set comes first and
    // decides, because its cards only have English names ("Treasure" for "Tesoro").
    const token = found.length > 1 && (extra !== null || readsAsToken(lines, line, code.matched));
    const sets = token ? [found[1]] : found;
    // The code gives printing and language. The name picks between the set and its token set
    // and double-checks the number.
    let first: CatalogCard | null = null;
    for (const number of collectorNumbers(lines, line, code.matched)) {
      for (const set of sets) {
        const card = await printing(set, number, language);
        if (!card) continue;
        if (token || !name || nameSeen(card, lines, name)) return { kind: 'card', card, via: 'code', language, foil, confirm: false };
        first ??= card;
      }
    }
    // Number unreadable or not matching the name (blur, glare): set and language are still sure,
    // so the name is looked up inside that set, where Scryfall also knows the Italian names.
    if (name && !token) {
      for (const set of sets) {
        const byName = await nameInSet(name, set);
        // Scryfall's fuzzy match returns *some* card even for garbled text (another line, the
        // table behind the card): only a card whose name really is the one read counts.
        if (!byName?.collectorNumber || !nameMatches(byName, name)) continue;
        const card = (await printing(set, byName.collectorNumber, language)) ?? byName;
        return { kind: 'card', card, via: 'code', language, foil, confirm: true };
      }
    }
    // Without a name match the card must be read the same way twice.
    if (first) return { kind: 'card', card: first, via: 'code', language, foil, confirm: true };
  }
  // Older cards have no code: fall back to the name, always read twice.
  // A token's name is just its creature type: by name it would match a real card.
  if (name && extra !== 'token') {
    const card = await scryfallFuzzyName(extra === 'emblem' ? `${name} Emblem` : name);
    if (card && nameMatches(card, name)) return { kind: 'card', card, via: 'name', confirm: true };
  }
  return { kind: 'query', query: name };
}

// --- One Piece: card code at the bottom right, e.g. "OP01-024" or "ST10-005" ----------------

async function identifyOnePiece(lines: OcrLine[], name: string): Promise<ScanResult> {
  for (const line of lines) {
    const code = readOnePieceCode(line.text);
    if (!code) continue;
    const found = (await onepieceProvider.search(code).catch(() => [])).find((card) => card.collectorNumber === code);
    if (found) return { kind: 'card', card: found, via: 'code', confirm: false };
  }
  return { kind: 'query', query: name };
}

// --- Pokémon: only the name at the top, matched exactly against TCGdex -----------------------

async function identifyPokemon(name: string): Promise<ScanResult> {
  if (name.length >= 3) {
    const target = normalizeText(name);
    const found = (await pokemonProvider.search(name).catch(() => []))
      .find((card) => [card.name, card.nameIt, card.nameEn].some((value) => normalizeText(value) === target));
    if (found) return { kind: 'card', card: found, via: 'name', confirm: true };
  }
  return { kind: 'query', query: name };
}

/** Recognizes a card from the text read on its photo. */
export async function identifyCard(db: SQLiteDatabase, game: GameId, lines: OcrLine[]): Promise<ScanResult> {
  const name = guessName(lines);
  switch (game) {
    case 'yugioh':
      return identifyYugioh(db, lines, name);
    case 'magic':
      return identifyMagic(lines, name);
    case 'onepiece':
      return identifyOnePiece(lines, name);
    default:
      return identifyPokemon(name);
  }
}
