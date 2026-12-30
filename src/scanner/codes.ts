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
      if (number) { found.push({ set, region, number: digits(number), tail, language: YUGIOH_LANGUAGES[region] }); continue; }
      // Special Editions and promos of a set: "ITSE4", "ENSP1", "SE3". Kept as read: only the same number counts.
      const special = tail.match(/^([A-Z1]{2})?([A-Z0-9]{2}[0-9OISBLK])/);
      if (special) found.push({ set, region: special[1] ?? '', number: special[2], tail, language: YUGIOH_LANGUAGES[special[1] ?? ''] });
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

// --- Magic frames without a set code: "Illus. Rebecca Guay / © 1993-1998 Wizards of the Coast, Inc. 229/350" ---

/** With only the artist when the last line was not read. `year` is missing when it was not readable: then only a number makes the line useful. */
export type MagicOldFrame = { year?: number; number?: string; artist?: string };

/** Copyright year, number and artist from the bottom of the old frames, and of the "retro" ones of today. */
export function readMagicOldFrame(lines: OcrLine[]): MagicOldFrame | null {
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const owner = line.text.match(/w.{0,2}[zs]ards|\bcoast\b/i);
    if (!owner) continue;
    const before = line.text.slice(0, owner.index);
    const years = [...before.matchAll(/(?<!\d)(?:199[3-9]|20[0-4]\d)(?!\d)/g)];
    const last = years[years.length - 1];
    // "1993-2901": the end of the range was misread, and its start is not the year of the card.
    const year = last && !/^\s*[-–—]\s*\S/.test(before.slice(last.index + 4)) ? Number(last[0]) : undefined;
    const printed = /(?:^|\s)([0-9OISBL|]{1,4})(?:\s*\/\s*([0-9OISBL|]{2,3}))?\s*$/i;
    // After "Coast, Inc.", or on its own just to the right when OCR splits the line.
    const height = Math.max(line.height, 8);
    const after = line.text.match(/coast[\s.,]*(?:[il1|]nc[\s.,]*)?(.*)$/i)?.[1] ?? '';
    const beside = lines.filter((other) => other !== line && other.left > line.left && Math.abs(other.top - line.top) <= height * 0.8 && other.height <= height * 1.5).map((other) => other.text.trim());
    let number: string | undefined;
    for (const text of [after, ...beside.filter((value) => /^[0-9OISBL|/\s]+$/i.test(value))]) {
      const match = text.toUpperCase().match(printed);
      // "2/2" is power and toughness, not a number out of a total.
      if (!match || !/\d/.test(match[1]) || (match[2] && Number(digits(match[2])) < 50)) continue;
      const value = Number(digits(match[1]));
      if (value > 0) { number = String(value); break; }
    }
    if (!year && !number) continue;
    const above = lines.filter((other) => other.top < line.top && line.top - other.top <= height * 4).sort((a, b) => b.top - a.top);
    const credit = above.map(illustrator).find(Boolean)
      // Between 2003 and 2014 a small brush takes the place of "Illus.".
      ?? above.map((other) => other.text.replace(/^[^\p{L}]+/u, '').trim()).find((text) => (text.match(/\p{L}/gu)?.length ?? 0) >= 5 && !/\d/.test(text));
    return { ...(year ? { year } : {}), ...(number ? { number } : {}), ...(credit ? { artist: credit.trim() } : {}) };
  }
  // The small line of the owner was not read: only these frames write "Illus.", so the artist still helps.
  const artist = [...lines].sort((a, b) => b.top - a.top).map(illustrator).find(Boolean);
  return artist ? { artist } : null;
}

/** "Illus. Rebecca Guay" → Rebecca Guay. */
const illustrator = (line: Pick<OcrLine, 'text'>) => line.text.match(/^\W*[il1|!]{2,4}us[.,:;]?\s*(.{3,})$/i)?.[1]?.trim();

/** How much of a rules text is among the lines read, 0 to 1: it is the most readable part of the old frames. */
export function textSeen(text: string, lines: Pick<OcrLine, 'text'>[]): number {
  const wordsOf = (value: string) => new Set(plain(value.replace(/\{.*?\}/g, ' ')).split(/[^a-z0-9]+/).filter((word) => word.length >= 4));
  const wanted = [...wordsOf(text)];
  if (wanted.length < 4) return 0;
  const read = wordsOf(lines.map((line) => line.text).join(' '));
  return wanted.filter((word) => read.has(word)).length / wanted.length;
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

/** The rarity box right of a One Piece code: "OP05-119 SEC 2", or a line of its own just after it. */
export function readOnePieceRarity(lines: OcrLine[], codeLine: OcrLine): string | null {
  const text = codeLine.text.toUpperCase();
  const code = text.match(ONE_PIECE_CODE);
  if (!code) return null;
  const box = /^[^A-Z0-9]*(SEC|SR|UC|TR|C|R|L)(?![A-Z])/;
  const after = text.slice((code.index ?? 0) + code[0].length).match(box);
  if (after) return after[1];
  const right = lines.filter((line) => line !== codeLine
    && Math.abs(line.top - codeLine.top) <= codeLine.height
    && line.left > codeLine.left
    && line.left - codeLine.left <= codeLine.height * 12
    && /^(SEC|SR|UC|TR|C|R|L)(\s*\d)?$/.test(line.text.trim().toUpperCase()));
  return right.length === 1 ? right[0].text.trim().toUpperCase().match(box)?.[1] ?? null : null;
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

// --- Names, for the games whose code needs a second check -----------------------------------------

const letters = (value: string | undefined) => plain(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Whether one of the names is written on a line. Whole words, so "Mew" is not found in "Mewtwo"; long
 * names also with OCR typos. Lines about evolutions name another Pokémon and do not count.
 */
export function nameWritten(names: (string | undefined)[], lines: Pick<OcrLine, 'text'>[]): boolean {
  const texts = lines
    .filter((line) => !/evol\w* (from|da|di|de)\b|entwickelt/i.test(line.text))
    .map((line) => ` ${letters(line.text)} `);
  return names.some((name) => {
    const wanted = letters(name);
    if (wanted.replace(/ /g, '').length < 3) return false;
    if (texts.some((text) => text.includes(` ${wanted} `))) return true;
    if (wanted.length < 6) return false;
    return texts.some((text) => {
      const words = text.trim().split(' ');
      const size = wanted.split(' ').length;
      // Same number of words, or glued to the next one ("Charizardex").
      for (let start = 0; start + size <= words.length; start += 1) {
        const read = words.slice(start, start + size).join(' ');
        if (Math.abs(read.length - wanted.length) <= 2 && editDistance(read, wanted) <= Math.floor(wanted.length / 6)) return true;
      }
      return false;
    });
  });
}

// --- Pokémon: "SVI IT 025/198" at the bottom left; before 2023 only "025/202" ----------------------

const POKEMON_LANGUAGES: Record<string, string> = { EN: 'en', IT: 'it', '1T': 'it', LT: 'it', FR: 'fr', DE: 'de', ES: 'es', PT: 'pt' };
/** Letters of special numbers: "TG12/TG30", "GG05/GG70", "SV12/SV94", "RC5/RC32"… */
const POKEMON_PREFIX = /^(TG|GG|[S5]V|RC|[S5]H|[S5]L|RT|H)([0-9OISBL|]{1,3})$/;
/** Promos before 2023 carry only their own number: "SWSH123", "SM34". */
const POKEMON_PROMO = /(?:^|[^A-Z0-9])([S5]W[S5]H|HG[S5]{2}|[S5]M|XY|BW|DP)\s?([0-9OISB]{2,3})(?![0-9A-Z/])/;

export type PokemonCode = {
  /** Code of the set as in the catalog ("SVI"), when it was read. */
  set?: string;
  language?: string;
  /** "25" or "TG12", without zeros in front. */
  number: string;
  /** The number after the slash. */
  total?: number;
  /** Letters of a special number, "" for ordinary ones. */
  prefix: string;
};

function pokemonNumber(text: string): { prefix: string; value: number } | null {
  const special = text.match(POKEMON_PREFIX);
  const value = Number(digits(special ? special[2] : text));
  if (!/\d/.test(digits(text)) || !Number.isInteger(value) || value <= 0 || value > 999) return null;
  return { prefix: (special?.[1] ?? '').replace('5', 'S'), value };
}

/**
 * The set code and language printed since 2023, among the real ones: "SVI IT", also as "SVIIT" or
 * with look-alike letters ("5VI IT"), but not words of the rules text.
 */
export function readPokemonSet(text: string, codes: ReadonlySet<string>): { set: string; language: string; rest: string } | null {
  const line = text.toUpperCase();
  for (const match of line.matchAll(/(?=(?:^|[^A-Z0-9]|(?<=(?:^|[^A-Z0-9])[A-Z]))([A-Z0-9]{3})[\s.•·-]{0,2}(EN|IT|1T|LT|FR|DE|ES|PT)(?![A-Z]))/g)) {
    const [, read, language] = match;
    const set = codes.has(read) ? read : [...codes].find((code) => code.length === 3 && lookAlikeKey(code) === lookAlikeKey(read));
    if (set) return { set, language: POKEMON_LANGUAGES[language], rest: line.slice(line.indexOf(read, match.index) + read.length).replace(/^[\s.•·-]*(EN|IT|1T|LT|FR|DE|ES|PT)/, ' ') };
  }
  return null;
}

/** Every possible card code in the text, the most complete first. `codes` are the set codes that exist. */
export function readPokemonCodes(lines: OcrLine[], codes: ReadonlySet<string>): PokemonCode[] {
  const found: PokemonCode[] = [];
  const add = (code: PokemonCode) => {
    if (!found.some((other) => other.set === code.set && other.number === code.number && other.total === code.total)) found.push(code);
  };
  const sets = lines.flatMap((line) => {
    const read = readPokemonSet(line.text, codes);
    return read ? [{ ...read, line }] : [];
  });
  /** The set printed on the same line as the number, or beside it when OCR splits them. */
  const setNear = (line: OcrLine) => sets
    .filter((item) => item.line === line || Math.abs(item.line.top - line.top) <= Math.max(item.line.height, line.height) * 1.6)
    .sort((a, b) => Number(b.line === line) - Number(a.line === line) || Math.abs(a.line.top - line.top) - Math.abs(b.line.top - line.top))[0];
  // The number is at the bottom: lowest lines first.
  for (const line of [...lines].sort((a, b) => b.top - a.top)) {
    const text = line.text.toUpperCase();
    const near = setNear(line);
    for (const [, left, right] of text.matchAll(/([A-Z0-9|]{1,6})\s*\/\s*([A-Z0-9|]{2,5})/g)) {
      const total = pokemonNumber(right);
      // The number can be glued to the set line: "IT025/198".
      const number = pokemonNumber(left) ?? pokemonNumber(left.slice(-3));
      if (!total || !number || total.value < 5) continue;
      const prefix = number.prefix || total.prefix;
      // "TG12/TG30" with one side misread is still a special number.
      if (number.prefix && total.prefix && number.prefix !== total.prefix) continue;
      add({ set: near?.set, language: near?.language, number: `${prefix}${number.value}`, total: total.value, prefix });
    }
    // Promos and energies: "SVP IT 050", without a total.
    if (near && !/\//.test(text)) {
      const alone = (near.line === line ? near.rest : text).match(/(?:^|[^A-Z0-9])([0-9OISB]{3})(?![0-9A-Z])/);
      if (alone && /\d/.test(alone[1])) add({ set: near.set, language: near.language, number: String(Number(digits(alone[1]))), prefix: '' });
    }
    const promo = text.match(POKEMON_PROMO);
    if (promo && /\d/.test(promo[2])) {
      const prefix = promo[1].replace(/5/g, 'S');
      add({ number: `${prefix}${Number(digits(promo[2]))}`, prefix });
    }
  }
  return found.sort((a, b) => Number(Boolean(b.set)) - Number(Boolean(a.set)) || Number(b.total !== undefined) - Number(a.total !== undefined));
}

/** "Charizard-ex" → "Charizard": the last part is a logo that OCR reads badly or not at all. */
export const pokemonBaseName = (name: string) => name.replace(/[\s-]+(ex|gx|v|vmax|vstar|v-astro|v-union|break|lv\.?\s?x|δ|☆)$/i, '').trim();

// --- Lorcana: "14/204 • IT • 3" at the bottom left --------------------------------------------------

const LORCANA_LANGUAGES: Record<string, string> = { EN: 'en', IT: 'it', '1T': 'it', LT: 'it', DE: 'de', FR: 'fr', JA: 'ja', JP: 'ja' };
const LORCANA_CODE = /(?:^|[^A-Z0-9])([0-9OISBL|]{1,3})([A-E]?)\s*\/\s*([0-9OISBL|]{2,3}|P[0-9IOL]|C[0-9IOL]|D[0-9]{2}|PD[0-9]|CC[0-9]|DIS|RPH)(?![A-Z0-9])(?:[^A-Z0-9]{0,5}(EN|IT|1T|LT|DE|FR|JA|JP)(?![A-Z]))?(?:[^A-Z0-9]{0,5}(Q?[0-9OISBL|]{1,2})(?![A-Z0-9]))?/;

/** `set` is missing when the last part was not readable. */
export type LorcanaCode = { number: string; total: string; language?: string; set?: string };

export function readLorcanaCode(text: string): LorcanaCode | null {
  const match = text.toUpperCase().match(LORCANA_CODE);
  if (!match || !/\d/.test(digits(match[1]))) return null;
  const [, number, variant, total, language, set] = match;
  // "7/10" alone is not a card: the short totals of the Quest decks need the language beside them.
  if (/^.{2}$/.test(total) && !/^[PC]/.test(total) && !language) return null;
  return {
    number: `${Number(digits(number))}${variant}`,
    total: /^[A-Z]{3}$|^[A-Z]{2}\d/.test(total) ? total : /^[PCD]/.test(total) ? `${total[0]}${digits(total.slice(1))}` : digits(total),
    language: language ? LORCANA_LANGUAGES[language] : undefined,
    // Without the language the last number could be anything.
    set: language && set ? (set.startsWith('Q') ? `Q${digits(set.slice(1))}` : String(Number(digits(set)))) : undefined,
  };
}

// --- Riftbound: "OGN • 066/298" at the bottom left, "066a" for alternate art and "299*" for signed --

export type RiftCode = { set: string; number: string; mark: string; total: string };

export function readRiftCode(text: string, sets: readonly string[]): RiftCode | null {
  for (const [, read, number, mark, total] of text.toUpperCase().matchAll(/([A-Z0-9]{3})[^A-Z0-9]{0,4}([0-9OISBL|]{3})\s?([A-Z*★☆]?)\s*\/\s*([0-9OISBL|]{3})/g)) {
    const set = sets.find((code) => code === read) ?? sets.find((code) => lookAlikeKey(code) === lookAlikeKey(read));
    if (!set || !/\d/.test(digits(number))) continue;
    return { set, number: digits(number), mark: /[*★☆]/.test(mark) ? '*' : mark.toLowerCase(), total: digits(total) };
  }
  return null;
}
