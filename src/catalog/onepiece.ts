import { cachedKeep, inBatches, normalizeText, searchWords } from './cache';
import type { CardData } from './cardData';
import extraDons from './donCards.json';
import { onePieceLegality, onePieceRules } from './onepieceRules';
import { readDonName, readOnePieceName } from './onepieceVersions';
import type { CardCatalogProvider, CatalogCard, CatalogPrinting } from './types';

const API_ROOT = 'https://optcgapi.com/api';

type OptcgSet = { set_name: string; set_id: string };

type OptcgApiCard = {
  card_name: string;
  set_name?: string;
  set_id?: string;
  card_set_id?: string;
  rarity?: string;
  card_color?: string;
  card_type?: string;
  sub_types?: string;
  card_image_id?: string;
  card_image?: string;
  /** DON!! cards only: name and set together, "DON!! Card (Luffy) - One Piece Promotion Cards (OP-PR)". */
  optcg_don_name?: string;
  thumbnail?: string;
  card_text?: string | null;
  card_cost?: string | number | null;
  card_power?: string | number | null;
  life?: string | number | null;
  counter_amount?: string | number | null;
  attribute?: string | null;
  /** TCGplayer market price, in dollars: only tells the versions apart, see onepiecePrices.ts. */
  market_price?: number | null;
  /** Day of the price, "2026-12-22". */
  date_scraped?: string;
};

const FIELDS = ['card_name', 'set_name', 'set_id', 'card_set_id', 'rarity', 'card_color', 'card_type', 'sub_types', 'card_image_id', 'card_image', 'optcg_don_name', 'market_price', 'date_scraped', 'card_text', 'card_cost', 'card_power', 'life', 'counter_amount', 'attribute'] as const;

async function requestJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_ROOT}/${path}/`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`OPTCG API request failed (${response.status})`);
  return response.json() as Promise<T>;
}

/** A list of cards with only the fields the app reads: read again each day, the old one serving offline. */
function cardList(path: string) {
  return cachedKeep(`optcg:v3:${path}`, async () => {
    const cards = await requestJson<OptcgApiCard[]>(path);
    return cards.map((card) => Object.fromEntries(FIELDS.map((key) => [key, card[key]])) as OptcgApiCard);
  });
}

/**
 * Every printing, by card code ("OP01-024"): boosters first, then starter decks, then promos.
 * DON!! cards have no code: they are kept by artwork, under donKey.
 */
type Catalog = Map<string, CatalogPrinting[]>;
/** Text and numbers by card code, shared by its versions. */
const rules = new Map<string, OptcgApiCard>();
const DON_KEY = 'DON:';
const donKey = (name: string | undefined) => `${DON_KEY}${normalizeText(name)}`;
let catalogPromise: Promise<Catalog> | undefined;

function loadCatalog(): Promise<Catalog> {
  catalogPromise ??= (async () => {
    const sets = await cachedKeep('optcg:sets', () => requestJson<OptcgSet[]>('allSets'));
    const lists: OptcgApiCard[][] = sets.map(() => []);
    let failed = 0;
    await inBatches(sets.map((set, index) => ({ set, index })), 3, async ({ set, index }) => {
      try {
        lists[index] = await cardList(`sets/${encodeURIComponent(set.set_id)}`);
      } catch {
        failed += 1;
      }
    });
    const [decks, promos, dons] = await Promise.all(['allSTCards', 'allPromos', 'allDonCards'].map((path) => cardList(path).catch(() => {
      failed += 1;
      return [] as OptcgApiCard[];
    })));
    const catalog = buildCatalog([...lists.flat(), ...decks], promos);
    addDonCards(catalog, withMissingDons(dons));
    if (!catalog.size) throw new Error('OPTCG API unavailable');
    // Something is missing: usable now, but tried again at the next search.
    if (failed) catalogPromise = undefined;
    return catalog;
  })().catch((error: unknown) => {
    catalogPromise = undefined;
    throw error;
  });
  return catalogPromise;
}

const priceOf = (card: OptcgApiCard) => (card.market_price && card.market_price > 0 ? { marketUsd: card.market_price, marketUsdDate: card.date_scraped } : {});

function buildCatalog(cards: OptcgApiCard[], promos: OptcgApiCard[]): Catalog {
  const catalog: Catalog = new Map();
  const ids = new Set<string>();
  const add = (card: OptcgApiCard, promo: boolean) => {
    const printing = mapCard(card, promo);
    if (!printing.collectorNumber) return;
    if (!rules.has(printing.collectorNumber)) rules.set(printing.collectorNumber, card);
    // The same image id is used for different printings (a set card and its promo): the set tells them apart.
    const base = printing.externalId;
    const inSet = `${base}@${promo ? 'promo' : printing.setCode ?? ''}`;
    let id = ids.has(base) ? inSet : base;
    for (let n = 2; ids.has(id); n += 1) id = `${inSet}.${n}`;
    ids.add(id);
    const printings = catalog.get(printing.collectorNumber) ?? [];
    // Two versions with the same label in one set stay two choices.
    const label = printing.finishLabel;
    const taken = (value: string | undefined) => printings.some((p) => p.setName === printing.setName && p.finishLabel === value);
    let unique = label;
    for (let n = 2; taken(unique); n += 1) unique = `${label} ${n}`;
    printings.push({ ...printing, externalId: id, finishLabel: unique });
    catalog.set(printing.collectorNumber, printings);
  };
  cards.forEach((card) => add(card, false));
  promos.forEach((card) => add(card, true));
  return catalog;
}

/** The cards and pictures the live list lacks, from donCards.json; one it has by now is left out. */
function withMissingDons(dons: OptcgApiCard[]): OptcgApiCard[] {
  const key = (card: OptcgApiCard) => `${normalizeText(card.card_name)}|${normalizeText(card.set_name)}`;
  const live = new Set(dons.map(key));
  const extra = new Map((extraDons as OptcgApiCard[]).map((card) => [key(card), card]));
  const pictured = dons.map((don) => (don.card_image ? don : { ...don, card_image: extra.get(key(don))?.card_image, thumbnail: extra.get(key(don))?.thumbnail }));
  return [...pictured, ...(extraDons as OptcgApiCard[]).filter((card) => !live.has(key(card)))
    .map((card) => ({ ...card, optcg_don_name: `${card.card_name} - ${card.set_name} (${card.set_id})` }))];
}

function addDonCards(catalog: Catalog, dons: OptcgApiCard[]) {
  const ids = new Set<string>();
  for (const don of dons) {
    const { name, label } = readDonName(don.card_name);
    const full = don.optcg_don_name ?? don.card_name;
    // The catalog's own ids are row numbers: the full name stays the same if the list changes.
    const base = `don:${normalizeText(full).replace(/^don!!\s*(card)?/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'base'}`;
    let id = base;
    for (let n = 2; ids.has(id); n += 1) id = `${base}.${n}`;
    ids.add(id);
    // A few have no set of their own, only the one in the full name.
    const setName = don.set_name ?? full.match(/\s-\s(.+?)(?:\s\([^()]*\))?$/)?.[1];
    const promo = !setName || setName === 'One Piece Promotion Cards';
    const setCode = promo ? 'Promo' : don.set_id ?? full.match(/\(([A-Z]+-?\d+)\)$/)?.[1];
    const key = donKey(name);
    const printings = catalog.get(key) ?? [];
    let unique = label;
    for (let n = 2; printings.some((p) => p.setName === setName && p.finishLabel === unique); n += 1) unique = `${label} ${n}`;
    printings.push({
      game: 'onepiece',
      externalId: id,
      name: label === 'Normale' ? name : `${name} (${label})`,
      nameEn: name,
      language: 'en',
      setName,
      setId: promo ? 'promo' : setCode,
      setCode,
      imageUrl: don.card_image || undefined,
      thumbnailUrl: don.thumbnail ?? (don.card_image || undefined),
      rarity: 'DON!!',
      typeLine: 'DON!!',
      finishLabel: unique,
      ...priceOf(don),
    });
    catalog.set(key, printings);
  }
}

function mapCard(card: OptcgApiCard, promo: boolean): CatalogPrinting {
  const collectorNumber = card.card_set_id ?? '';
  const externalId = card.card_image_id ?? collectorNumber;
  const { name, label } = readOnePieceName(card.card_name, externalId, promo);
  return {
    game: 'onepiece',
    externalId,
    // The binder shows the version next to the name; the plain name stays for prices and scanner.
    name: label === 'Normale' ? name : `${name} (${label})`,
    nameEn: name,
    language: 'en',
    setName: card.set_name,
    // Promos carry the set of the card they reprint: they are a set of their own.
    setId: promo ? 'promo' : card.set_id,
    setCode: promo ? 'Promo' : card.set_id,
    collectorNumber,
    collectorNumberLabel: collectorNumber || undefined,
    imageUrl: card.card_image,
    thumbnailUrl: card.card_image,
    rarity: card.rarity,
    colors: card.card_color ? card.card_color.split(/[\s/]+/).filter(Boolean) : undefined,
    typeLine: [card.card_type, card.sub_types].filter(Boolean).join(' · ') || undefined,
    finishLabel: label,
    ...priceOf(card),
  };
}

/** Every printing of a card code, loading the catalog the first time. */
export async function onePiecePrintings(code: string): Promise<CatalogPrinting[]> {
  return (await loadCatalog()).get(code) ?? [];
}

/** Every printing in the catalog, DON!! cards included. */
export async function allOnePiecePrintings(): Promise<CatalogPrinting[]> {
  return [...(await loadCatalog()).values()].flat();
}

const present = (value: unknown): string | undefined => {
  const text = String(value ?? '').trim();
  return text && !/^(null|none|-)$/i.test(text) ? text : undefined;
};

/** Text and numbers of a card code, with the formats it can be played in. */
export async function onePieceData(code: string): Promise<CardData | null> {
  const printing = (await onePiecePrintings(code))[0];
  const card = rules.get(code);
  if (!printing || !card) return null;
  const stats: [string, string][] = [];
  const add = (label: string, value: unknown) => { const text = present(value); if (text) stats.push([label, text]); };
  add('Costo', card.card_cost);
  add('Vita', card.life);
  add('Potenza', card.card_power);
  add('Counter', card.counter_amount);
  add('Attributo', card.attribute);
  const cost = Number(present(card.card_cost));
  const text = present(card.card_text)?.replace(/<br\s*\/?>/gi, '\n');
  return {
    identity: `onepiece:${code.toUpperCase()}`,
    nameEn: printing.nameEn ?? printing.name,
    text,
    textLanguage: 'en',
    kind: card.card_type ?? '',
    cost: Number.isFinite(cost) ? cost : undefined,
    stats,
    attribute: present(card.attribute),
    colors: printing.colors,
    ...onePieceLegality(await onePieceRules(), code),
    ...(/any number of (this card|cards)/i.test(text ?? '') ? { maxCopies: null } : {}),
    image: printing.imageUrl,
  };
}

/** "don", "don!!", "don luffy", but not "donquixote". */
const DON_QUERY = /^don(?:!+\s*|\s+|$)(.*)$/;

/** Every DON!! card with all the words ("luffy gold"): "Alternate Art" is a different picture in each set. */
function searchDon(catalog: Catalog, words: string[]): CatalogCard[] {
  return [...catalog.entries()].filter(([key]) => key.startsWith(DON_KEY)).flatMap(([, printings]) => {
    return printings.filter((p) => { const text = normalizeText(`${p.name} ${p.setName ?? ''} ${p.setCode ?? ''}`); return words.every((word) => text.includes(word)); });
    // The list then shows the set under the name, instead of "DON!!" twice.
  }).map((card) => ({ ...card, typeLine: undefined })).sort((left, right) => left.name.localeCompare(right.name) || (left.setCode ?? '').localeCompare(right.setCode ?? ''));
}

/** One Piece via OPTCG API. Cards are printed in English (no Italian edition exists). */
export const onepieceProvider: CardCatalogProvider = {
  game: 'onepiece',
  source: 'optcgapi',
  label: 'OPTCG API',
  searchHint: 'Nome inglese o codice, es. Luffy o OP01-024. Per le DON!!: “DON” o “DON Luffy”',
  // All the DON!! artworks can be browsed: they have no code to search for.
  resultLimit: (query) => (DON_QUERY.test(normalizeText(query)) ? 400 : undefined),
  async search(query: string, signal?: AbortSignal): Promise<CatalogCard[]> {
    const wanted = normalizeText(query);
    if (wanted.length < 2) return [];
    const words = searchWords(query);
    if (!words.length) return [];
    const catalog = await loadCatalog();
    if (signal?.aborted) return [];
    const don = wanted.match(DON_QUERY);
    const dons = searchDon(catalog, (don ? don[1] : wanted).split(/\s+/).filter(Boolean));
    // One result per card: set and version are chosen on its sheet.
    const cards = [...catalog.entries()]
      .filter(([key]) => !key.startsWith(DON_KEY))
      .map(([, printings]) => {
        const first = printings.find((p) => p.finishLabel === 'Normale') ?? printings[0];
        return { ...first, name: first.nameEn ?? first.name };
      })
      .filter((card) => words.every((word) => normalizeText(card.name).includes(word)) || normalizeText(card.collectorNumber).includes(wanted))
      .sort((left, right) => Number(!normalizeText(left.name).startsWith(wanted)) - Number(!normalizeText(right.name).startsWith(wanted)));
    return don ? [...dons, ...cards] : [...cards, ...dons];
  },
  async getPrintings(card: CatalogCard): Promise<CatalogPrinting[]> {
    const printings = await onePiecePrintings(card.collectorNumber ?? donKey(card.nameEn ?? card.name));
    return printings.length ? printings : [card];
  },
};
