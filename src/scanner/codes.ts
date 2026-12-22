/**
 * Reading card codes out of OCR text. Pure functions, without network or storage, so they can be
 * tested on their own.
 */
import type { OcrLine } from './ocr';

/** Lower case without accents, as normalizeText in ../catalog/cache (which pulls in the database). */
const plain = (value: string | undefined) => (value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

/** Digits that OCR often reads as letters. */
export const digits = (value: string) => value.replace(/[Oo]/g, '0').replace(/[IlL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** The card name is printed at the top: the highest line made mostly of letters. */
export function guessName(lines: OcrLine[]): string {
  const candidates = [...lines]
    .sort((a, b) => a.top - b.top)
    .map((line) => line.text.replace(/[^\p{L}\p{N}\s',.\-!&:]/gu, '').trim())
    .filter((text) => text.length >= 3 && (text.match(/\p{L}/gu)?.length ?? 0) >= text.length * 0.6);
  return candidates[0] ?? '';
}

// --- Yu-Gi-Oh!: set number under the artwork, e.g. "MAMS-IT040" or "LOB-005" ---------------

/** Region letters in a Yu-Gi-Oh! set number, e.g. MAMS-IT040, with the ways OCR misreads "IT". */
const YUGIOH_LANGUAGES: Record<string, string> = { IT: 'it', '1T': 'it', LT: 'it', EN: 'en', E: 'en', DE: 'de', G: 'de', FR: 'fr', F: 'fr', SP: 'es', S: 'es', PT: 'pt', P: 'pt', JP: 'ja' };

/** `tail` is everything read after the hyphen (other text can follow the number); `number` its three digits. */
export type YugiohCode = { set: string; region: string; number: string; tail: string; language?: string };

/** Every possible set number in a line: "MAMS-IT040" → set MAMS, region IT, number 040, Italian. */
export function readYugiohCodes(text: string): YugiohCode[] {
  const line = text.toUpperCase().replace(/\s+/g, '');
  const found: YugiohCode[] = [];
  // With the hyphen, or without it when the region is there: "RA01IT043".
  for (const pattern of [/([A-Z0-9]{2,5})[-–—](?=([A-Z0-9]{3,6}))/g, /([A-Z0-9]{3,4})((?:[I1L]T|EN)[0-9OISB]{3})/g]) {
    for (const [, set, tail] of line.matchAll(pattern)) {
      // "IT040" and "005", but also Speed Duel and deck numbers: "ITS02", "ITL23".
      const plainNumber = tail.match(/^([A-Z1]{1,2})?([0-9OISB]{3})/);
      const letterNumber = tail.match(/^([A-Z1]{2})([A-Z][0-9OISBL]{2})/);
      const [, region = '', number] = plainNumber ?? letterNumber ?? [];
      if (number) found.push({ set, region, number: digits(number), tail, language: YUGIOH_LANGUAGES[region] });
    }
  }
  return found;
}

/** Characters OCR confuses, all brought to the digit: "RAO1", "RA0I" and "RA01" become the same. */
export const lookAlikeKey = (value: string) => value.toUpperCase().replace(/[OQ]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');

/** The real set behind the letters read, or null. Text glued before the code ("KRA01") is dropped. */
export function matchYugiohSet(read: string, sets: ReadonlySet<string>, byLook: ReadonlyMap<string, string>): string | null {
  for (let start = 0; start === 0 || read.length - start >= 3; start += 1) {
    const text = read.slice(start);
    const match = sets.has(text) ? text : byLook.get(lookAlikeKey(text));
    if (match) return match;
  }
  return null;
}

/**
 * The real number of a set ("IT043") behind the text read after the hyphen ("1TO43", "IT043LINK").
 * The region is often misread or not listed: then any region with that number, Italian first.
 */
export function matchYugiohTail(code: Pick<YugiohCode, 'tail' | 'number'>, tails: readonly string[]): string | null {
  for (let length = Math.min(code.tail.length, 6); length >= 3; length -= 1) {
    const text = code.tail.slice(0, length);
    const match = tails.find((tail) => tail === text) ?? tails.find((tail) => lookAlikeKey(tail) === lookAlikeKey(text));
    if (match) return match;
  }
  const sameNumber = tails.filter((tail) => /^[A-Z]{0,2}\d{3}$/.test(tail) && tail.endsWith(code.number));
  return sameNumber.find((tail) => tail.startsWith('IT')) ?? sameNumber[0] ?? null;
}

// --- Magic: collector number and "DMU • IT" at the bottom left (cards since 2014) ----------

/** Language codes printed next to the set code, mapped to Scryfall's. */
const MAGIC_LANGUAGES: Record<string, string> = {
  EN: 'en', IT: 'it', '1T': 'it', LT: 'it', DE: 'de', FR: 'fr', ES: 'es', SP: 'es', PT: 'pt',
  JP: 'ja', JA: 'ja', RU: 'ru', KO: 'ko', CS: 'zhs', CT: 'zht',
};
const MAGIC_SET_LINE = /([A-Z0-9]{3,5})\s*([^A-Z0-9\s]{0,2})\s*(EN|IT|1T|LT|DE|FR|ES|SP|PT|JP|JA|RU|KO|CS|CT)\b/;
/** Foil copies print a star between set and language ("DMU ★ IT") where others have a dot. */
const FOIL_MARK = /[★☆✦✧✩✪✫✬✭✮✯✰*]/;
/** "DMU • IT" → set DMU (as read, possibly with OCR look-alikes), Italian, not foil. */
export function readMagicSetLine(text: string): { set: string; language: string; foil: boolean; matched: string } | null {
  const match = text.toUpperCase().match(MAGIC_SET_LINE);
  if (!match) return null;
  return { set: match[1], language: MAGIC_LANGUAGES[match[3]], foil: FOIL_MARK.test(match[2]), matched: match[0] };
}

/**
 * Tokens and emblems, from their type line ("Pedina Creatura — Zombie", "Token Creature", "Emblema").
 * Only a line that starts with the word counts: rules text often says "crea una pedina".
 */
export function readMagicExtraKind(lines: Pick<OcrLine, 'text'>[]): 'token' | 'emblem' | null {
  for (const line of lines) {
    const text = line.text.trim().toUpperCase();
    if (/^EMBLEM(A)?\b/.test(text)) return 'emblem';
    if (/^(PEDINA|TOKEN)\b/.test(text)) return 'token';
  }
  return null;
}

/** Collector numbers on the set line and the line above it: "0123", "123/269", "R 0123". */
function codeLines(lines: OcrLine[], setLine: OcrLine) {
  const height = Math.max(setLine.height, 8);
  return lines
    .filter((line) => line === setLine || (line.top < setLine.top && setLine.top - line.top <= height * 3.2 && Math.abs(line.left - setLine.left) <= height * 8))
    .sort((a, b) => (a === setLine ? 1 : b === setLine ? -1 : b.top - a.top));
}

/**
 * The rarity letter after the number says a token ("015/019 T") or an emblem ("018/019 E"):
 * those live in the set's token set on Scryfall, under English names only.
 */
export function readsAsToken(lines: OcrLine[], setLine: OcrLine, setText: string): boolean {
  return codeLines(lines, setLine).some((line) => {
    const text = line === setLine ? line.text.toUpperCase().replace(setText, ' ') : line.text.toUpperCase();
    return /[0-9OISBL|]{1,4}\s*(?:\/\s*[0-9OISBL|]{1,4})?\s+[TE]\b/.test(text);
  });
}

export function collectorNumbers(lines: OcrLine[], setLine: OcrLine, setText: string): string[] {
  const nearby = codeLines(lines, setLine);
  const numbers: string[] = [];
  for (const line of nearby) {
    const text = (line === setLine ? line.text.toUpperCase().replace(setText, ' ') : line.text.toUpperCase());
    // "123/269": the number before the slash is the collector number.
    const slashed = text.match(/([0-9OISBL|]{1,4})\s*\/\s*[0-9OISBL|]{1,4}/);
    const tokens = slashed ? [slashed[1]] : text.split(/[\s/]+/);
    for (const token of tokens) {
      if (!/^[0-9OISBL|]{1,4}$/.test(token) || !/[0-9]/.test(token)) continue;
      const number = String(Number(digits(token)));
      if (number !== '0' && number !== 'NaN' && !numbers.includes(number)) numbers.push(number);
    }
  }
  return numbers.slice(0, 3);
}

// --- One Piece: card code at the bottom right, e.g. "OP01-024" or "ST10-005" ----------------

const ONE_PIECE_CODE = /(?:^|[^A-Z0-9]|SP)((?:[O0]P|ST|EB|PRB)\s?[0-9OI]{2}|P)\s?[-–—]\s?([0-9OISB]{3})/;

/** Special cards print "SP" in a box just before the code, read in the same line or as one of its own. */
export function readsAsOnePieceSpecial(lines: OcrLine[], codeLine: OcrLine): boolean {
  if (/(?:^|[^A-Z0-9])SP\s*(?:(?:[O0]P|ST|EB|PRB)\s?[0-9OI]{2}|P)\s?[-–—]/.test(codeLine.text.toUpperCase())) return true;
  return lines.some((line) => line !== codeLine
    && line.text.trim().toUpperCase() === 'SP'
    && Math.abs(line.top - codeLine.top) <= codeLine.height
    && line.left < codeLine.left
    && codeLine.left - line.left <= codeLine.height * 5);
}

/** "OP01-024", also when OCR reads O for 0 in the digits. */
export function readOnePieceCode(text: string): string | null {
  // The rarity box ("SR") and the block number often join the line, and "SP" can come before.
  const match = text.toUpperCase().match(ONE_PIECE_CODE);
  if (!match) return null;
  const read = match[1].replace(/\s+/g, '').replace(/^0P/, 'OP');
  const prefix = read === 'P' ? 'P' : `${read.slice(0, -2)}${digits(read.slice(-2))}`;
  return `${prefix}-${digits(match[2])}`;
}

/** Guards against a wrong number read off the card: the name must look similar, OCR typos allowed. */
export function nameMatches(card: { name?: string; nameEn?: string; nameIt?: string }, name: string) {
  const target = plain(name).replace(/[^a-z0-9]/g, '');
  if (target.length < 3) return false;
  return [card.name, card.nameEn, card.nameIt].some((candidate) => {
    const value = plain(candidate).replace(/[^a-z0-9]/g, '');
    if (!value) return false;
    // The name line can be cut off on either side: compare the overlapping start.
    const length = Math.min(value.length, target.length);
    const a = value.slice(0, length);
    const b = target.slice(0, length);
    return editDistance(a, b) <= Math.max(1, Math.floor(length / 5));
  });
}

function editDistance(a: string, b: string) {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}
