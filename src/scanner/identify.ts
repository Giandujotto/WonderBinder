import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { normalizeText } from '../catalog/cache';
import { onepieceProvider } from '../catalog/onepiece';
import { pokemonProvider } from '../catalog/pokemon';
import { scryfallFuzzyName, scryfallPrinting, scryfallSetCodes } from '../catalog/scryfall';
import type { CatalogCard } from '../catalog/types';
import { ensureYugiohIndex, findYugiohPrintBySetNumber, searchYugiohIndex } from '../catalog/yugiohIndex';
import type { OcrLine } from './ocr';

export type ScanResult =
  /** The exact card (and, when a code was read, the exact printing). */
  | {
    kind: 'card';
    card: CatalogCard;
    via: 'code' | 'name';
    /** Language printed on the card, when the code says it (it may differ from the catalog printing). */
    language?: string;
    /** True when the read is not certain: the scanner waits for a second identical read. */
    confirm: boolean;
  }
  /** Nothing certain: the best text to search for, possibly empty. */
  | { kind: 'query'; query: string };

/** Digits that OCR often reads as letters. */
const digits = (value: string) => value.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** The card name is printed at the top: the highest line made mostly of letters. */
export function guessName(lines: OcrLine[]): string {
  const candidates = [...lines]
    .sort((a, b) => a.top - b.top)
    .map((line) => line.text.replace(/[^\p{L}\p{N}\s',.\-!&:]/gu, '').trim())
    .filter((text) => text.length >= 3 && (text.match(/\p{L}/gu)?.length ?? 0) >= text.length * 0.6);
  return candidates[0] ?? '';
}

// --- Yu-Gi-Oh!: set number under the artwork, e.g. "MAMS-IT040" or "LOB-005" ---------------

/** Region letters in a Yu-Gi-Oh! set number, e.g. MAMS-IT040. */
const YUGIOH_LANGUAGES: Record<string, string> = { IT: 'it', EN: 'en', E: 'en', DE: 'de', G: 'de', FR: 'fr', F: 'fr', SP: 'es', S: 'es', PT: 'pt', P: 'pt', JP: 'ja' };

async function identifyYugioh(db: SQLiteDatabase, lines: OcrLine[], name: string): Promise<ScanResult> {
  const hasIndex = await ensureYugiohIndex(db);
  if (hasIndex) {
    for (const line of lines) {
      const match = line.text.toUpperCase().replace(/\s+/g, '').match(/([A-Z0-9]{2,5})[-–]([A-Z]{1,2})?([0-9OISB]{3})/);
      if (!match) continue;
      const found = await findYugiohPrintBySetNumber(db, match[1], match[2] ?? '', digits(match[3]));
      if (found) return { kind: 'card', card: found, via: 'code', language: YUGIOH_LANGUAGES[match[2] ?? ''], confirm: false };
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

/** Language codes printed next to the set code, mapped to Scryfall's. */
const MAGIC_LANGUAGES: Record<string, string> = {
  EN: 'en', IT: 'it', '1T': 'it', LT: 'it', DE: 'de', FR: 'fr', ES: 'es', SP: 'es', PT: 'pt',
  JP: 'ja', JA: 'ja', RU: 'ru', KO: 'ko', CS: 'zhs', CT: 'zht',
};
const MAGIC_SET_LINE = /([A-Z0-9]{3,5})\s*[^A-Z0-9\s]{0,2}\s*(EN|IT|1T|LT|DE|FR|ES|SP|PT|JP|JA|RU|KO|CS|CT)\b/;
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

/** The set code as read, or the closest real one when OCR swapped a look-alike character. */
async function realSetCode(read: string): Promise<string | null> {
  const known = await knownSetCodes();
  if (!known) return read;
  if (known.has(read)) return read;
  for (let i = 0; i < read.length; i += 1) {
    const swap = LOOKALIKES[read[i]];
    if (swap && known.has(read.slice(0, i) + swap + read.slice(i + 1))) return read.slice(0, i) + swap + read.slice(i + 1);
  }
  return null;
}

/** Collector numbers on the set line and the line above it: "0123", "123/269", "R 0123". */
function collectorNumbers(lines: OcrLine[], setLine: OcrLine, setText: string): string[] {
  const height = Math.max(setLine.height, 8);
  const nearby = lines
    .filter((line) => line === setLine || (line.top < setLine.top && setLine.top - line.top <= height * 3.2 && Math.abs(line.left - setLine.left) <= height * 8))
    .sort((a, b) => (a === setLine ? 1 : b === setLine ? -1 : b.top - a.top));
  const numbers: string[] = [];
  for (const line of nearby) {
    const text = (line === setLine ? line.text.toUpperCase().replace(setText, ' ') : line.text.toUpperCase());
    // "123/269": the number before the slash is the collector number.
    const slashed = text.match(/([0-9OISB]{1,4})\s*\/\s*[0-9OISB]{1,4}/);
    const tokens = slashed ? [slashed[1]] : text.split(/[\s/]+/);
    for (const token of tokens) {
      if (!/^[0-9OISB]{1,4}$/.test(token) || !/[0-9]/.test(token)) continue;
      const number = String(Number(digits(token)));
      if (number !== '0' && number !== 'NaN' && !numbers.includes(number)) numbers.push(number);
    }
  }
  return numbers.slice(0, 3);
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

async function identifyMagic(lines: OcrLine[], name: string): Promise<ScanResult> {
  // Lowest lines first: the code is at the bottom, and the rules text can contain look-alikes.
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const match = line.text.toUpperCase().match(MAGIC_SET_LINE);
    if (!match) continue;
    const set = await realSetCode(match[1]);
    if (!set) continue;
    const language = MAGIC_LANGUAGES[match[2]];
    for (const number of collectorNumbers(lines, line, match[0])) {
      const card = await printing(set, number, language);
      if (!card) continue;
      // The code gives printing and language. The name only double-checks the number:
      // if it does not match, the card must be read the same way twice before it counts.
      const confirmed = !name || nameMatches(card, name);
      return { kind: 'card', card, via: 'code', language, confirm: !confirmed };
    }
  }
  // Older cards have no code: fall back to the name, always read twice.
  if (name) {
    const card = await scryfallFuzzyName(name);
    if (card) return { kind: 'card', card, via: 'name', confirm: true };
  }
  return { kind: 'query', query: name };
}

/** Guards against a wrong number read off the card: the name must look similar. */
function nameMatches(card: CatalogCard, name: string) {
  const target = normalizeText(name).replace(/[^a-z0-9]/g, '');
  return [card.name, card.nameEn, card.nameIt].some((candidate) => {
    const value = normalizeText(candidate).replace(/[^a-z0-9]/g, '');
    return value && target && (value.includes(target.slice(0, 6)) || target.includes(value.slice(0, 6)));
  });
}

// --- One Piece: card code at the bottom right, e.g. "OP01-024" or "ST10-005" ----------------

async function identifyOnePiece(lines: OcrLine[], name: string): Promise<ScanResult> {
  for (const line of lines) {
    const match = line.text.toUpperCase().replace(/\s+/g, '').match(/\b((?:OP|ST|EB|PRB)[0-9OI]{2}|P)[-–]([0-9OISB]{3})\b/);
    if (!match) continue;
    const prefix = match[1] === 'P' ? 'P' : `${match[1].slice(0, -2)}${digits(match[1].slice(-2))}`;
    const code = `${prefix}-${digits(match[2])}`;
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
