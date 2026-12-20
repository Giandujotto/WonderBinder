import table from './magicTokenNames.json';

// Scryfall has tokens, emblems and dungeons only in English: the app names them in Italian itself.
// The table comes from scripts/build-magic-token-names.mjs.

/** Same as normalizeText in ./cache, which pulls in the database: lower case, no accents. */
const normalizeText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

const TYPES: Record<string, string> = table.types;
const NAMES: Record<string, string> = table.names;

/** Longest types first, so "Time Lord" wins over "Lord". */
const TYPE_KEYS = Object.keys(TYPES).sort((a, b) => b.length - a.length);

/** "Elf Warrior" → ["Elf", "Warrior"], or null when a word is not a type. */
function splitTypes(name: string, keys: string[], lookup: (key: string) => string | undefined): string[] | null {
  const parts: string[] = [];
  let rest = name.trim();
  while (rest) {
    const key = keys.find((candidate) => rest === candidate || rest.startsWith(`${candidate} `));
    if (!key || !lookup(key)) return null;
    parts.push(key);
    rest = rest.slice(key.length).trim();
  }
  return parts.length ? parts : null;
}

function translateOne(name: string): string | undefined {
  if (NAMES[name]) return NAMES[name];
  const emblem = name.match(/^(.*) Emblem$/);
  if (emblem) return `Emblema di ${emblem[1]}`;
  // Names made of types: Italian puts them the other way round ("Elf Warrior" → "Guerriero Elfo").
  const parts = splitTypes(name, TYPE_KEYS, (key) => TYPES[key]);
  return parts ? parts.map((part) => TYPES[part]).reverse().join(' ') : undefined;
}

/** Italian name of a token, emblem or dungeon ("Treasure" → "Tesoro"), if known. Two faces stay two. */
export function italianTokenName(name: string): string | undefined {
  const faces = name.split(' // ');
  const translated = faces.map(translateOne);
  return translated.every(Boolean) ? translated.join(' // ') : undefined;
}

const reverseNames = new Map(Object.entries(NAMES).map(([english, italian]) => [normalizeText(italian), english]));
const reverseTypes = new Map(Object.entries(TYPES).map(([english, italian]) => [normalizeText(italian), english]));
const REVERSE_TYPE_KEYS = [...reverseTypes.keys()].sort((a, b) => b.length - a.length);

/**
 * English words to search for an Italian token name ("Tesoro" → "Treasure", "Guerriero Elfo" →
 * "Warrior Elf"), or null. Scryfall matches every word in any order, so the order does not matter.
 */
export function englishTokenQuery(query: string): string | null {
  const target = normalizeText(query);
  if (!target) return null;
  const named = reverseNames.get(target);
  if (named) return named;
  const emblem = target.match(/^emblema di (.+)$/);
  if (emblem) return `${emblem[1]} Emblem`;
  const parts = splitTypes(target, REVERSE_TYPE_KEYS, (key) => reverseTypes.get(key));
  return parts ? parts.map((part) => reverseTypes.get(part)).join(' ') : null;
}
