import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { normalizeText } from '../catalog/cache';
import { onepieceProvider } from '../catalog/onepiece';
import { pokemonProvider } from '../catalog/pokemon';
import { scryfallFuzzyName, scryfallPrinting } from '../catalog/scryfall';
import type { CatalogCard } from '../catalog/types';
import { ensureYugiohIndex, findYugiohPrintBySetNumber, searchYugiohIndex } from '../catalog/yugiohIndex';
import type { OcrLine } from './ocr';

export type ScanResult =
  /** The exact card (and, when a code was read, the exact printing). */
  | { kind: 'card'; card: CatalogCard; via: 'code' | 'name' }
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

async function identifyYugioh(db: SQLiteDatabase, lines: OcrLine[], name: string): Promise<ScanResult> {
  const hasIndex = await ensureYugiohIndex(db);
  if (hasIndex) {
    for (const line of lines) {
      const match = line.text.toUpperCase().replace(/\s+/g, '').match(/([A-Z0-9]{2,5})[-–]([A-Z]{1,2})?([0-9OISB]{3})/);
      if (!match) continue;
      const found = await findYugiohPrintBySetNumber(db, match[1], match[2] ?? '', digits(match[3]));
      if (found) return { kind: 'card', card: found, via: 'code' };
    }
    if (name) {
      const rows = await searchYugiohIndex(db, name, 5);
      const target = normalizeText(name);
      const exact = rows.find((row) => normalizeText(row.nameIt) === target || normalizeText(row.nameEn) === target);
      if (exact) {
        return {
          kind: 'card',
          via: 'name',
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

// --- Magic: "0123" and "DMU • IT" at the bottom left of modern cards -----------------------

async function identifyMagic(lines: OcrLine[], name: string): Promise<ScanResult> {
  const text = lines.map((line) => line.text).join('\n');
  const setLine = text.match(/\b([A-Z0-9]{3,5})\s*[•·.*\-]\s*(EN|IT|DE|FR|ES|PT|JA|JP)\b/);
  if (setLine) {
    // Collector number: "0123", "123/280" or "0123 R", on the line above the set code.
    const numbers = [...text.matchAll(/\b([0-9]{1,4})(?:\s*\/\s*[0-9]{1,4})?(?:\s+[CURMLSTP])?\b/g)].map((m) => String(Number(m[1])));
    const lang = setLine[2] === 'JP' ? 'ja' : setLine[2].toLowerCase();
    for (const number of [...new Set(numbers)].filter((n) => n !== '0').slice(0, 4)) {
      const card = await scryfallPrinting(setLine[1], number, lang);
      if (card && (!name || nameMatches(card, name))) return { kind: 'card', card, via: 'code' };
    }
  }
  if (name) {
    const card = await scryfallFuzzyName(name);
    if (card) return { kind: 'card', card, via: 'name' };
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
    if (found) return { kind: 'card', card: found, via: 'code' };
  }
  return { kind: 'query', query: name };
}

// --- Pokémon: only the name at the top, matched exactly against TCGdex -----------------------

async function identifyPokemon(name: string): Promise<ScanResult> {
  if (name.length >= 3) {
    const target = normalizeText(name);
    const found = (await pokemonProvider.search(name).catch(() => []))
      .find((card) => [card.name, card.nameIt, card.nameEn].some((value) => normalizeText(value) === target));
    if (found) return { kind: 'card', card: found, via: 'name' };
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
