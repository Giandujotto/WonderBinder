import { cachedKeep, inBatches, normalizeText, rankByName, MAX_RESULTS } from './cache';
import { identityFor, type CardData } from './cardData';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

/** LorcanaJSON: free, keyless files with every Disney Lorcana card, one per set and language (https://lorcanajson.org). */
const ROOT = 'https://lorcanajson.org/files/current';
const WEEK = 7 * 24 * 60 * 60 * 1000;
type Lang = 'en' | 'it';

type SourceCard = {
  id: number; number: number; variant?: string; setCode: string; fullIdentifier: string; fullName: string;
  type: string; color?: string; colors?: string[]; cost?: number; rarity?: string; subtypes?: string[];
  fullText?: string; strength?: number; willpower?: number; lore?: number; moveCost?: number; inkwell?: boolean;
  maxCopiesInDeck?: number | null; promoGrouping?: string;
  images?: { full?: string; thumbnail?: string };
  externalLinks?: { cardmarketId?: number; cardTraderId?: number };
  allowedInFormats?: Record<string, { allowed: boolean; bannedSinceDate?: string }>;
};
type SourceSet = { name: string; releaseDate?: string; cards: SourceCard[] };

const FIELDS = ['id', 'number', 'variant', 'setCode', 'fullIdentifier', 'fullName', 'type', 'color', 'colors', 'cost', 'rarity', 'subtypes', 'fullText', 'strength', 'willpower', 'lore', 'moveCost', 'inkwell', 'maxCopiesInDeck', 'promoGrouping', 'images', 'externalLinks', 'allowedInFormats'] as const;
/** The Italian files repeat the numbers: only the words are kept. */
const ITALIAN_FIELDS = ['id', 'fullName', 'fullText', 'images'] as const;

export type LorcanaEntry = { card: SourceCard; set: { code: string; name: string; released?: string }; it?: Pick<SourceCard, 'fullName' | 'fullText' | 'images'> };
type Catalog = { all: LorcanaEntry[]; byId: Map<string, LorcanaEntry>; byName: Map<string, LorcanaEntry[]>; byCode: Map<string, LorcanaEntry> };

/** One set in one language, or null when it does not exist (yet). */
function loadSet(lang: Lang, code: string): Promise<SourceSet | null> {
  return cachedKeep(`lorcana:v1:${lang}:${code}`, async () => {
    const response = await fetch(`${ROOT}/${lang}/sets/setdata.${code}.json`, { headers: { Accept: 'application/json' } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`LorcanaJSON non disponibile (${response.status}).`);
    const set = (await response.json()) as SourceSet;
    const fields: readonly string[] = lang === 'en' ? FIELDS : ITALIAN_FIELDS;
    return {
      name: set.name,
      releaseDate: set.releaseDate,
      cards: (set.cards ?? []).map((card) => Object.fromEntries(fields.map((key) => [key, card[key as keyof SourceCard]]).filter(([, value]) => value !== undefined)) as SourceCard),
    };
  }, WEEK, true);
}

/** Main sets are numbered from 1, Illumineer's Quests "Q1", "Q2"…: asked in groups until none is left. */
async function loadSeries(prefix: string, step: number, onFail: () => void): Promise<{ code: string; en: SourceSet; it: SourceSet | null }[]> {
  const found: { code: string; en: SourceSet; it: SourceSet | null }[] = [];
  for (let start = 1; start < 100; start += step) {
    const codes = Array.from({ length: step }, (_, index) => `${prefix}${start + index}`);
    const before = found.length;
    await inBatches(codes, 4, async (code) => {
      try {
        const [en, it] = await Promise.all([loadSet('en', code), loadSet('it', code).catch(() => { onFail(); return null; })]);
        if (en?.cards.length) found.push({ code, en, it });
      } catch {
        onFail();
      }
    });
    if (found.length === before) break;
  }
  return found;
}

/** The code printed at the bottom without the language: "14/204 • IT • 3" → "14/204|3". */
export const lorcanaCodeKey = (number: string, total: string, set: string) =>
  `${number.toUpperCase().replace(/^0+(?=\d)/, '')}/${total.toUpperCase()}|${set.toUpperCase()}`;

function keyOfIdentifier(identifier: string) {
  // The first promos: "1 TFC • EN • 5/P1".
  const first = identifier.match(/TFC.*?(\d+)\/(P\d)$/);
  if (first) return lorcanaCodeKey(first[1], first[2], 'TFC');
  const [number, , set] = identifier.split('•').map((part) => part.trim());
  const [left, right] = (number ?? '').split('/');
  return right && set ? lorcanaCodeKey(left, right, set) : null;
}

let catalogPromise: Promise<Catalog> | undefined;
export function loadLorcana(): Promise<Catalog> {
  catalogPromise ??= (async () => {
    let failed = false;
    const onFail = () => { failed = true; };
    const [main, quests] = await Promise.all([loadSeries('', 6, onFail), loadSeries('Q', 4, onFail)]);
    const catalog: Catalog = { all: [], byId: new Map(), byName: new Map(), byCode: new Map() };
    const sets = [...main, ...quests].sort((a, b) => (a.en.releaseDate ?? '').localeCompare(b.en.releaseDate ?? ''));
    for (const { code, en, it } of sets) {
      const italian = new Map((it?.cards ?? []).map((card) => [card.id, card]));
      for (const card of en.cards) {
        const entry: LorcanaEntry = { card, set: { code, name: en.name, released: en.releaseDate }, it: italian.get(card.id) };
        catalog.all.push(entry);
        catalog.byId.set(String(card.id), entry);
        catalog.byName.set(card.fullName, [...(catalog.byName.get(card.fullName) ?? []), entry]);
        const key = keyOfIdentifier(card.fullIdentifier);
        if (key && !catalog.byCode.has(key)) catalog.byCode.set(key, entry);
      }
    }
    if (!catalog.all.length) throw new Error('LorcanaJSON non disponibile.');
    // A set is missing: usable now, asked again at the next search.
    if (failed) catalogPromise = undefined;
    return catalog;
  })().catch((error: unknown) => {
    catalogPromise = undefined;
    throw error;
  });
  return catalogPromise;
}

const inksOf = (card: SourceCard) => card.colors ?? (card.color ? card.color.split('-') : []);
const isPromo = (card: SourceCard) => /\/[A-Z]/.test(card.fullIdentifier) || Boolean(card.promoGrouping);
/** "14/204", "4a/204", "3/P1": the number as printed. */
const numberOf = (card: SourceCard) => {
  const printed = card.fullIdentifier.split('•')[0].trim();
  return /^\S+\/\S+$/.test(printed) ? printed : card.promoGrouping ? `${card.number}/${card.promoGrouping}` : `${card.number}${card.variant ?? ''}`;
};

export function lorcanaPrinting(entry: LorcanaEntry, lang: Lang): CatalogPrinting {
  const { card, set, it } = entry;
  const italian = lang === 'it' && it ? it : undefined;
  const version = ['Enchanted', 'Epic', 'Iconic'].includes(card.rarity ?? '') ? card.rarity : isPromo(card) ? 'Promo' : undefined;
  return {
    game: 'lorcana',
    externalId: `${card.id}${lang === 'it' && it ? '@it' : ''}`,
    name: italian?.fullName ?? card.fullName,
    nameEn: card.fullName,
    nameIt: it?.fullName,
    language: italian ? 'it' : 'en',
    setName: set.name,
    setId: set.code,
    setCode: set.code,
    setReleasedAt: set.released,
    collectorNumber: numberOf(card),
    collectorNumberLabel: numberOf(card),
    imageUrl: (italian?.images ?? card.images)?.full,
    thumbnailUrl: (italian?.images ?? card.images)?.thumbnail,
    rarity: card.rarity,
    colors: inksOf(card),
    typeLine: [card.type, card.subtypes?.join('/')].filter(Boolean).join(' · '),
    finishLabel: [italian ? 'IT' : 'EN', version].filter(Boolean).join(' · '),
  };
}

/** Both languages of a card, Italian first. */
const inBothLanguages = (entry: LorcanaEntry) => [...(entry.it ? [lorcanaPrinting(entry, 'it')] : []), lorcanaPrinting(entry, 'en')];

/** The catalog id of a printing, without the language. */
export const lorcanaCardId = (externalId: string) => externalId.replace(/@it$/, '');

/** The card with a printed code; Italian when the copy is Italian. */
export async function lorcanaByCode(number: string, total: string, set: string, language: string): Promise<CatalogPrinting | null> {
  const entry = (await loadLorcana()).byCode.get(lorcanaCodeKey(number, total, set));
  return entry ? lorcanaPrinting(entry, language === 'it' ? 'it' : 'en') : null;
}

/** Cards with this number and total in any set, when the set was not readable. */
export async function lorcanaByNumber(number: string, total: string): Promise<LorcanaEntry[]> {
  const start = lorcanaCodeKey(number, total, '');
  return [...(await loadLorcana()).byCode].filter(([key]) => key.startsWith(start)).map(([, entry]) => entry);
}

/** The printings whose full name (either language) is the one given. */
export async function lorcanaByName(name: string): Promise<CatalogPrinting[]> {
  const wanted = normalizeText(name);
  return (await loadLorcana()).all
    .filter(({ card, it }) => normalizeText(card.fullName) === wanted || normalizeText(it?.fullName) === wanted)
    .map((entry) => lorcanaPrinting(entry, normalizeText(entry.it?.fullName) === wanted ? 'it' : 'en'));
}

/** Rules text on one line per ability: the source breaks it where the card does. */
const clean = (text: string | undefined) => text?.replace(/-\n/g, '-').replace(/\n(?![A-ZÀ-Ý][A-ZÀ-Ý' ,!?’-]{3,})/g, ' ').trim() || undefined;

export function lorcanaData(entry: LorcanaEntry): CardData {
  const { card, it } = entry;
  const stats: [string, string][] = [];
  const add = (label: string, value: number | undefined) => { if (value !== undefined) stats.push([label, String(value)]); };
  add('Costo', card.cost);
  add('Forza', card.strength);
  add('Volontà', card.willpower);
  add('Leggenda', card.lore);
  add('Movimento', card.moveCost);
  if (card.inkwell !== undefined) stats.push(['Calamaio', card.inkwell ? 'sì' : 'no']);
  const legality = (format: string) => {
    const rule = card.allowedInFormats?.[format];
    return !rule || rule.allowed ? 'legal' as const : rule.bannedSinceDate ? 'banned' as const : 'not_legal' as const;
  };
  return {
    identity: identityFor('lorcana', card.fullName),
    nameEn: card.fullName,
    text: clean(it?.fullText) ?? clean(card.fullText),
    textLanguage: it?.fullText ? 'it' : 'en',
    kind: card.type,
    cost: card.cost,
    stats,
    colors: inksOf(card),
    inkwell: card.inkwell,
    legal: { core: legality('Core'), infinity: legality('Infinity') },
    // Only on cards with a limit of their own ("Dalmatian Puppy" 99, null for no limit).
    ...(card.maxCopiesInDeck !== undefined ? { maxCopies: card.maxCopiesInDeck } : {}),
    image: (it?.images ?? card.images)?.full,
  };
}

/** Lorcana via LorcanaJSON: names, text and pictures in Italian for the sets printed in Italian. */
export const lorcanaProvider: CardCatalogProvider = {
  game: 'lorcana',
  source: 'lorcanajson',
  label: 'LorcanaJSON',
  searchHint: 'Nome in italiano o inglese, es. Elsa o Topolino, oppure il numero, es. 14/204',
  async search(query, signal) {
    const wanted = normalizeText(query);
    if (wanted.length < 2) return [];
    const { byName } = await loadLorcana();
    if (signal?.aborted) return [];
    const words = wanted.split(/[\s-]+/).filter(Boolean);
    const cards: CatalogCard[] = [];
    for (const entries of byName.values()) {
      const text = normalizeText(`${entries[0].card.fullName} ${entries.find((entry) => entry.it)?.it?.fullName ?? ''}`);
      const matching = /^\d+[a-e]?\/\w+$/.test(wanted) ? entries.filter(({ card }) => normalizeText(numberOf(card)) === wanted) : words.every((word) => text.includes(word)) ? entries : [];
      if (!matching.length) continue;
      // The ordinary card, latest set first: set and version are chosen on its sheet.
      const plainest = [...matching].reverse().find(({ card }) => !isPromo(card) && !['Enchanted', 'Epic', 'Iconic'].includes(card.rarity ?? '')) ?? matching[0];
      const nameIt = entries.find((entry) => entry.it)?.it?.fullName;
      cards.push({ ...lorcanaPrinting(plainest, plainest.it ? 'it' : 'en'), nameIt });
    }
    return rankByName(cards, query).slice(0, MAX_RESULTS);
  },
  async getPrintings(card) {
    const { byName, byId } = await loadLorcana();
    const name = byId.get(lorcanaCardId(card.externalId))?.card.fullName ?? card.nameEn ?? card.name;
    const printings = (byName.get(name) ?? []).flatMap(inBothLanguages);
    return printings.length ? printings : [card];
  },
};
