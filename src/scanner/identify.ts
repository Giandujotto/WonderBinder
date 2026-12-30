import type { SQLiteDatabase } from 'expo-sqlite';
import type { GameId } from '../db/cards';
import { normalizeText } from '../catalog/cache';
import { onePiecePrintings } from '../catalog/onepiece';
import { pickOnePieceVersion } from '../catalog/onepieceVersions';
import { scryfallByNumber, scryfallFuzzyName, scryfallPrinting, scryfallProvider, scryfallSetCodes } from '../catalog/scryfall';
import type { CatalogCard } from '../catalog/types';
import { versionsOf } from '../catalog/versions';
import { ensureYugiohIndex, findYugiohIdsByName, findYugiohPrintByCode, getYugiohIndexCard } from '../catalog/yugiohIndex';
import type { OcrLine, ScanRead } from './ocr';
import { NEW_GAMES } from './newGames';
import { STAR_LIKENESS, starLikeness } from './star';
import { collectorNumbers, guessName, nameMatches, readMagicExtraKind, readMagicOldFrame, readMagicSetLine, readsAsOnePieceSpecial, readsAsToken, readOnePieceCode, readOnePieceRarity, readYugiohCodes, textSeen } from './codes';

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
    /** The code is shared by several versions (Yu-Gi-Oh! rarities): the review asks to choose. */
    checkVersion?: boolean;
    /** Magic: found by name inside the set because the number was not read, and it may be another version. */
    guessed?: boolean;
    /**
     * One Piece: the code is shared by all versions of the card. `code` keeps reads of one copy
     * together, `marked` says a star or "SP" was seen (it never appears on an ordinary card).
     */
    version?: { code: string; marked: boolean; certain: boolean };
  }
  /** Nothing certain: the best text to search for, possibly empty. */
  | { kind: 'query'; query: string };

// --- Yu-Gi-Oh!: set number under the artwork, e.g. "MAMS-IT040" or "LOB-005" ---------------

async function identifyYugioh(db: SQLiteDatabase, lines: OcrLine[], name: string): Promise<ScanResult> {
  if (!(await ensureYugiohIndex(db))) return { kind: 'query', query: name };
  // The name, when it is exactly a card's, decides the card; the code then says the printing.
  const ids = name ? await findYugiohIdsByName(db, name) : [];
  for (const line of lines) {
    for (const code of readYugiohCodes(line.text)) {
      const found = await findYugiohPrintByCode(db, code, ids);
      if (!found) continue;
      return {
        kind: 'card',
        card: found.card,
        via: 'code',
        language: code.language,
        // The name (foil, glare) often cannot be read: then the code alone must be read twice.
        confirm: !ids.length && !nameMatches(found.card, name),
        checkVersion: found.variants > 1,
      };
    }
  }
  const card = ids.length ? await getYugiohIndexCard(db, ids[0]) : null;
  if (!card) return { kind: 'query', query: name };
  return {
    kind: 'card',
    via: 'name',
    confirm: true,
    card: {
      game: 'yugioh',
      externalId: card.id,
      name: card.nameIt ?? card.nameEn,
      nameEn: card.nameEn,
      nameIt: card.nameIt ?? undefined,
      typeLine: card.typeLine ?? undefined,
      ...(/^\d+$/.test(card.id)
        ? { imageUrl: `https://images.ygoprodeck.com/images/cards/${card.id}.jpg`, thumbnailUrl: `https://images.ygoprodeck.com/images/cards_small/${card.id}.jpg` }
        : {}),
    },
  };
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
/** The card with a name, in a set or (with no set) in any. */
function cardNamed(name: string, set = '') {
  const key = `${set}/${normalizeText(name)}`;
  let lookup = nameLookups.get(key);
  if (!lookup) {
    lookup = scryfallFuzzyName(name, set || undefined).catch(() => {
      nameLookups.delete(key);
      return null;
    });
    nameLookups.set(key, lookup);
  }
  return lookup;
}

/** Whether the card has more versions in its set (showcase, promo pack…): only the number tells them apart. */
const versionLookups = new Map<string, Promise<boolean>>();
function hasOtherVersions(card: CatalogCard) {
  let lookup = versionLookups.get(card.externalId);
  if (!lookup) {
    lookup = scryfallProvider.getPrintings(card)
      .then((printings) => versionsOf(printings.filter((item) => item.setCode === card.setCode)).length > 1)
      .catch(() => {
        versionLookups.delete(card.externalId);
        return true;
      });
    versionLookups.set(card.externalId, lookup);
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

const numberLookups = new Map<string, ReturnType<typeof scryfallByNumber>>();
function cardsNumbered(number: string, year: number) {
  const key = `${year}/${number}`;
  let lookup = numberLookups.get(key);
  if (!lookup) {
    lookup = scryfallByNumber(number, year).catch(() => {
      numberLookups.delete(key);
      return [];
    });
    numberLookups.set(key, lookup);
  }
  return lookup;
}

/**
 * Old and "retro" frames. Year and number leave a handful of cards in all of Magic: name or artist say
 * which, and artist and rules text matter most because the old lettering of the names is hard to read. Cards
 * before 1998 have no number either: name and year give the set.
 */
async function identifyOldFrame(lines: OcrLine[], name: string): Promise<ScanResult | null> {
  const old = readMagicOldFrame(lines);
  if (!old) return null;
  const { year, number, artist } = old;
  if (number && year) {
    const scored = (await cardsNumbered(number, year)).map((item) => ({
      card: item.card,
      named: nameSeen(item.card, lines, name),
      drawn: Boolean(artist && item.artist && nameMatches({ name: item.artist }, artist)),
      told: textSeen(item.text ?? '', lines),
    }));
    // English and Italian are two entries with the same artist: name and text say which one it is.
    const score = (item: (typeof scored)[number]) => (item.named ? 2 : 0) + (item.told >= 0.5 ? 2 : 0) + (item.drawn ? 1 : 0);
    const most = Math.max(0, ...scored.map(score));
    const best = scored.filter((item) => score(item) === most).sort((a, b) => b.told - a.told || Number(b.card.language === 'en') - Number(a.card.language === 'en'));
    const several = new Set(best.map((item) => `${item.card.setCode}/${item.card.nameEn}`)).size > 1;
    // The same artist can have two cards with that number: without name or text there is no telling.
    if (most >= 2 || (most === 1 && !several)) {
      const { card } = best[0];
      return { kind: 'card', card, via: 'code', language: card.language, confirm: most < 3 || several, guessed: several, checkVersion: several };
    }
  }
  const byName = name ? await cardNamed(name) : null;
  if (!byName || !nameMatches(byName, name)) return null;
  const printings = await scryfallProvider.getPrintings(byName).catch(() => []);
  const released = (when: number) => printings.filter((item) => Number(item.setReleasedAt?.slice(0, 4)) === when);
  const byArtist = (list: typeof printings) => list.filter((item) => item.oldFrame && artist && item.artist && nameMatches({ name: item.artist }, artist));
  // Without the year, the number of a card with that name; without both, its artist on an old frame.
  let inYear = year ? (released(year).length ? released(year) : released(year + 1)) : number ? printings.filter((item) => item.collectorNumber === number) : byArtist(printings);
  if (!inYear.length) return null;
  // The same set can have the card in the frame of today too: what was read tells them apart.
  const narrow = (list: typeof printings) => { if (list.length) inYear = list; };
  narrow(inYear.filter((item) => number && item.collectorNumber === number));
  if (number || lines.some((line) => /^\W*[il1|!]{2,4}us\b/i.test(line.text))) narrow(inYear.filter((item) => item.oldFrame));
  narrow(byArtist(inYear));
  const inEnglish = normalizeText(byName.nameEn) === normalizeText(name) || !inYear.some((item) => item.language === 'it' && nameSeen(item, lines, name));
  const card = inYear.find((item) => item.language === (inEnglish ? 'en' : 'it')) ?? inYear[0];
  // Still a guess: a modern card whose code was not read yet also shows its year.
  return { kind: 'card', card, via: 'code', language: card.language, confirm: true, guessed: true, checkVersion: new Set(inYear.map((item) => `${item.setCode}/${item.collectorNumber}`)).size > 1 };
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
        const byName = await cardNamed(name, set);
        // Scryfall's fuzzy match returns *some* card even for garbled text (another line, the
        // table behind the card): only a card whose name really is the one read counts.
        if (!byName?.collectorNumber || !nameMatches(byName, name)) continue;
        const card = (await printing(set, byName.collectorNumber, language)) ?? byName;
        const guessed = await hasOtherVersions(byName);
        return { kind: 'card', card, via: 'code', language, foil, confirm: true, guessed, checkVersion: guessed };
      }
    }
    // Without a name match the card must be read the same way twice.
    if (first) return { kind: 'card', card: first, via: 'code', language, foil, confirm: true };
  }
  if (extra === null) {
    const old = await identifyOldFrame(lines, name);
    if (old) return old;
  }
  // Older cards have no code: fall back to the name, always read twice.
  // A token's name is just its creature type: by name it would match a real card.
  if (name && extra !== 'token') {
    const card = await cardNamed(extra === 'emblem' ? `${name} Emblem` : name);
    if (card && nameMatches(card, name)) return { kind: 'card', card, via: 'name', confirm: true };
  }
  return { kind: 'query', query: name };
}

// --- One Piece: card code at the bottom right, e.g. "OP01-024" or "ST10-005" ----------------

async function identifyOnePiece({ lines, star }: ScanRead, name: string): Promise<ScanResult> {
  for (const line of lines) {
    const code = readOnePieceCode(line.text);
    if (!code) continue;
    const printings = await onePiecePrintings(code).catch(() => []);
    const marks = { star: star ? starLikeness(star) >= STAR_LIKENESS : null, special: readsAsOnePieceSpecial(lines, line), rarity: readOnePieceRarity(lines, line) };
    const found = pickOnePieceVersion(printings, marks);
    if (!found) continue;
    const marked = marks.special || marks.star === true || marks.rarity === 'TR';
    // A rarity this code was never printed in: code or rarity was misread, so it must repeat.
    const doubtful = marks.rarity !== null && !printings.some((printing) => printing.rarity === marks.rarity);
    return {
      kind: 'card',
      card: found.printing,
      via: 'code',
      // Without a mark, a second look: the star may have been blurred.
      confirm: printings.length > 1 || doubtful,
      version: { code, marked, certain: found.certain },
    };
  }
  return { kind: 'query', query: name };
}

/** Recognizes a card from the text read on its photo. */
export async function identifyCard(db: SQLiteDatabase, game: GameId, read: ScanRead): Promise<ScanResult> {
  const { lines } = read;
  const name = guessName(lines);
  switch (game) {
    case 'yugioh':
      return identifyYugioh(db, lines, name);
    case 'magic':
      return identifyMagic(lines, name);
    case 'onepiece':
      return identifyOnePiece(read, name);
    default:
      return NEW_GAMES[game](lines, name);
  }
}
