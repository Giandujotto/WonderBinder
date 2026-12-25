import { cached, cachedKeep, inBatches, normalizeText, rankByName, readCached, writeCached, MAX_RESULTS } from './cache';
import { identityFor, type CardData } from './cardData';
import { POKEMON_SETS, type PokemonSet } from './pokemonSets';
import type { CardCatalogProvider, CatalogCard } from './types';

/** TCGdex: free, keyless, multilingual Pokémon TCG database (https://tcgdex.dev). */
const API_ROOT = 'https://api.tcgdex.net/v2';
type Lang = 'it' | 'en';
/** Marks the English copy of a card that TCGdex also lists in Italian (same id in both languages). */
const ENGLISH_SUFFIX = '@en';

/** TCGdex card id of a printing ("sv03.5-001@en" → "sv03.5-001"). */
export function pokemonCardId(externalId: string) {
  return externalId.replace(ENGLISH_SUFFIX, '');
}

type CardBrief = { id: string; localId: string; name: string; image?: string };
type SetBrief = { id: string; name: string; cardCount?: { official?: number; total?: number } };
type CardDetail = CardBrief & {
  category?: string;
  rarity?: string;
  stage?: string;
  trainerType?: string;
  energyType?: string;
  types?: string[];
  set?: { id: string; name: string; cardCount?: { official?: number } };
  variants?: Record<string, boolean>;
  hp?: number;
  effect?: string;
  suffix?: string;
  evolveFrom?: string;
  retreat?: number;
  abilities?: { type?: string; name?: string; effect?: string }[];
  attacks?: { cost?: string[]; name?: string; effect?: string; damage?: number | string }[];
  weaknesses?: { type: string; value?: string }[];
  legal?: { standard?: boolean; expanded?: boolean };
};

/** Pokémon TCG Pocket (the phone game) is in the same database under upper-case ids: "A1-001", "P-A-001". */
const isPocket = (id: string) => /^[A-Z]/.test(id);

async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  const response = await fetch(`${API_ROOT}${path}`, { headers: { Accept: 'application/json' }, signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`TCGdex non disponibile (${response.status}).`);
  return response.json() as Promise<T>;
}

function setIdOf(cardId: string) {
  const separator = cardId.lastIndexOf('-');
  return separator > 0 ? cardId.slice(0, separator) : cardId;
}

/** Sets in release order; TCGdex lists them oldest first. */
function getSets(lang: Lang, signal?: AbortSignal) {
  return cached(`tcgdex:sets:${lang}`, async () => {
    const sets = (await requestJson<SetBrief[]>(`/${lang}/sets`, signal)) ?? [];
    return sets.map((set, index) => ({ id: set.id, name: set.name, order: index, official: set.cardCount?.official }));
  });
}

/** TCGdex pages its results: ask for enough to cover popular Pokémon (Pikachu has 150+ printings). */
async function searchByName(lang: Lang, name: string, signal?: AbortSignal, limit = 1000) {
  const params = new URLSearchParams({ name, 'pagination:itemsPerPage': String(limit) });
  return ((await requestJson<CardBrief[]>(`/${lang}/cards?${params.toString()}`, signal)) ?? []).filter((card) => !isPocket(card.id));
}

function toCatalogCard(
  card: CardBrief,
  lang: Lang,
  sets: Map<string, { name: string; official?: number }>,
): CatalogCard {
  const set = sets.get(setIdOf(card.id));
  return {
    game: 'pokemon',
    externalId: card.id,
    name: card.name,
    nameIt: lang === 'it' ? card.name : undefined,
    nameEn: lang === 'en' ? card.name : undefined,
    language: lang,
    setName: set?.name,
    setId: setIdOf(card.id),
    setCode: setIdOf(card.id).toUpperCase(),
    collectorNumber: card.localId,
    collectorNumberLabel: set?.official ? `${card.localId}/${set.official}` : card.localId,
    finishLabel: lang.toUpperCase(),
    imageUrl: card.image ? `${card.image}/high.webp` : undefined,
    thumbnailUrl: card.image ? `${card.image}/low.webp` : undefined,
  };
}

async function setMaps(signal?: AbortSignal) {
  const [it, en] = await Promise.all([getSets('it', signal), getSets('en', signal)]);
  return {
    it: new Map(it.map((set) => [set.id, set])),
    en: new Map(en.map((set) => [set.id, set])),
    order: new Map(en.map((set) => [set.id, set.order])),
  };
}

// --- Printed codes, for the scanner ---------------------------------------------------------------

const WEEK = 7 * 24 * 60 * 60 * 1000;
/** Languages whose names TCGdex has for the same sets. */
export type PokemonLanguage = 'it' | 'en' | 'fr' | 'de' | 'es' | 'pt';

/** Every set with its printed code: the table in the app, plus the sets released after it. */
export async function pokemonSets(): Promise<PokemonSet[]> {
  const known = new Set(POKEMON_SETS.map((set) => set.id));
  let partial: PokemonSet[] = [];
  const recent = await cachedKeep('tcgdex:recent-sets:v1', async () => {
    const all = (await requestJson<SetBrief[]>('/en/sets')) ?? [];
    const sets: PokemonSet[] = [];
    let failed = false;
    await inBatches(all.filter((set) => !known.has(set.id) && !isPocket(set.id)), 3, async ({ id }) => {
      const set = await requestJson<SetBrief & { releaseDate?: string; abbreviation?: { official?: string }; cards?: CardBrief[] }>(`/en/sets/${encodeURIComponent(id)}`).catch(() => { failed = true; return null; });
      if (!set) return;
      sets.push({
        id, name: set.name, code: set.abbreviation?.official?.split(':')[0] ?? '', official: set.cardCount?.official ?? 0, released: set.releaseDate ?? '',
        prefixes: [...new Set((set.cards ?? []).map((card) => card.localId.match(/^([A-Z]{1,4})\d+$/)?.[1]).filter((value): value is string => Boolean(value)))],
      });
    });
    // Not kept for a week when a set is missing: used now, asked again next time.
    if (failed) { partial = sets; throw new Error('TCGdex non disponibile'); }
    return sets;
  }, WEEK).catch(() => partial);
  return [...POKEMON_SETS, ...recent];
}

/** The cards of a set in one language: a few hundred names, kept on the phone. */
async function setCards(setId: string, lang: PokemonLanguage) {
  // A new set can still be missing in a language: asked again after a day, not after weeks.
  const absent = `tcgdex:noset:${lang}:${setId}`;
  if (await readCached(absent)) return [];
  return cachedKeep(`tcgdex:set:v1:${lang}:${setId}`, async () => {
    const set = await requestJson<{ cards?: CardBrief[] }>(`/${lang}/sets/${encodeURIComponent(setId)}`);
    if (!set?.cards?.length) {
      await writeCached(absent, true);
      throw new Error(`Set ${setId} non disponibile`);
    }
    return set.cards.map(({ id, localId, name, image }) => ({ id, localId, name, ...(image ? { image } : {}) }));
  }, 4 * WEEK);
}

/** "006", "6" and "TG06" → "6" and "TG6". */
export const pokemonNumberKey = (value: string) => value.toUpperCase().replace(/^([A-Z]*)0+(?=\d)/, '$1');

/** The card with a number in a set: its printing (Italian or English) and its name in every language asked. */
export async function pokemonInSet(set: PokemonSet, number: string, language: PokemonLanguage | undefined): Promise<{ card: CatalogCard; names: string[] } | null> {
  const languages = [...new Set<PokemonLanguage>([language ?? 'it', 'it', 'en'])];
  const lists = await Promise.all(languages.map((lang) => setCards(set.id, lang).catch(() => [])));
  const wanted = pokemonNumberKey(number);
  const found = lists.map((cards) => cards.find((card) => pokemonNumberKey(card.localId) === wanted));
  if (!found.some(Boolean)) return null;
  const it = found[languages.indexOf('it')];
  const en = found[languages.indexOf('en')];
  // Without a language on the card (before 2023) the Italian printing is shown when there is one.
  const lang: Lang = it && (language ?? 'it') === 'it' ? 'it' : 'en';
  const brief = (lang === 'it' ? it : en) ?? it ?? en;
  if (!brief) return null;
  const sets = new Map([[set.id, { name: set.name, official: set.official || undefined }]]);
  const card = toCatalogCard(brief, lang, sets);
  return {
    // The Italian copy of a card keeps the plain id, the English one has its suffix when both exist.
    card: { ...card, externalId: lang === 'en' && it ? `${brief.id}${ENGLISH_SUFFIX}` : brief.id, nameIt: it?.name, nameEn: en?.name, imageUrl: card.imageUrl ?? (en?.image ? `${en.image}/high.webp` : undefined), thumbnailUrl: card.thumbnailUrl ?? (en?.image ? `${en.image}/low.webp` : undefined) },
    names: [...new Set(found.map((item) => item?.name).filter((name): name is string => Boolean(name)))],
  };
}

// --- Text and rules -------------------------------------------------------------------------------

function pokemonText(card: CardDetail): string | undefined {
  const lines = [
    card.evolveFrom ? `Evolve da ${card.evolveFrom}` : undefined,
    card.effect,
    ...(card.abilities ?? []).map((ability) => [ability.name, ability.effect].filter(Boolean).join(': ')),
    ...(card.attacks ?? []).map((attack) => [
      [attack.cost?.length ? `[${attack.cost.join(', ')}]` : undefined, attack.name, attack.damage].filter(Boolean).join(' '),
      attack.effect,
    ].filter(Boolean).join(': ')),
  ];
  return lines.filter(Boolean).join('\n') || undefined;
}

/** Text, numbers and formats of a card, Italian text when TCGdex has it. */
export async function pokemonData(id: string): Promise<CardData | null> {
  const [english, italian] = await Promise.all([
    requestJson<CardDetail>(`/en/cards/${encodeURIComponent(id)}`),
    requestJson<CardDetail>(`/it/cards/${encodeURIComponent(id)}`).catch(() => null),
  ]);
  const card = english ?? italian;
  if (!card) return null;
  const italianText = italian ? pokemonText(italian) : undefined;
  const stats: [string, string][] = [];
  if (card.hp) stats.push(['PS', String(card.hp)]);
  if (card.weaknesses?.length) stats.push(['Debolezza', (italian ?? card).weaknesses?.map((item) => [item.type, item.value].filter(Boolean).join(' ')).join(', ') ?? '']);
  if (card.retreat !== undefined) stats.push(['Ritirata', String(card.retreat)]);
  const basicEnergy = card.category === 'Energy' && /^basic /i.test(card.name);
  const image = italian?.image ?? card.image;
  return {
    identity: identityFor('pokemon', card.name),
    nameEn: card.name,
    text: italianText ?? pokemonText(card),
    textLanguage: italianText ? 'it' : 'en',
    kind: [card.category === 'Pokémon' ? 'Pokemon' : card.category, card.stage ?? card.trainerType ?? (basicEnergy ? 'Basic' : card.energyType), /ace spec/i.test(card.rarity ?? '') ? 'ACE SPEC' : /^radiant /i.test(card.name) ? 'Radiant' : undefined].filter(Boolean).join(' '),
    stats,
    colors: card.types,
    ...(card.legal ? { legal: { standard: card.legal.standard ? 'legal' as const : 'not_legal' as const, expanded: card.legal.expanded ? 'legal' as const : 'not_legal' as const } } : {}),
    ...(basicEnergy ? { maxCopies: null } : {}),
    image: image ? `${image}/high.webp` : undefined,
  };
}

export const pokemonProvider: CardCatalogProvider = {
  game: 'pokemon',
  source: 'tcgdex',
  label: 'TCGdex',
  searchHint: 'Nome in italiano o inglese, es. Pikachu o Caos Gravitazionale',
  search(query, signal) {
    const trimmed = query.trim();
    return cached(`tcgdex:search:v5:${normalizeText(trimmed)}`, async () => {
      const [maps, italian, english] = await Promise.all([
        setMaps(signal),
        searchByName('it', trimmed, signal),
        searchByName('en', trimmed, signal),
      ]);
      // One result per distinct name: the user picks the exact printing in the next step.
      const byName = new Map<string, CatalogCard>();
      // Most Pokémon keep the same name in both languages, so a shared name is one result (Italian first).
      for (const card of italian) {
        const key = identityFor('pokemon', card.name);
        if (!byName.has(key) || (card.image && !byName.get(key)?.imageUrl)) byName.set(key, toCatalogCard(card, 'it', maps.it));
      }
      for (const card of english) {
        const key = identityFor('pokemon', card.name);
        const existing = byName.get(key);
        if (existing?.imageUrl) existing.nameEn ??= card.name;
        // A card without a picture is better than no card.
        else if (!existing || card.image) byName.set(key, toCatalogCard(card, 'en', maps.en));
      }
      return rankByName([...byName.values()], trimmed).slice(0, MAX_RESULTS);
    });
  },
  getPrintings(card, signal) {
    // Italian and English printings together: some sets exist only in English on TCGdex.
    const nameIt = card.nameIt ?? (card.language === 'it' ? card.name : undefined);
    const nameEn = card.nameEn ?? (card.language === 'en' ? card.name : undefined);
    return cached(`tcgdex:prints:v5:${nameIt ?? ''}:${nameEn ?? ''}`, async () => {
      const [maps, italian, english] = await Promise.all([
        setMaps(signal),
        nameIt ? searchByName('it', `eq:${nameIt}`, signal, 500) : Promise.resolve([]),
        nameEn ? searchByName('en', `eq:${nameEn}`, signal, 500) : Promise.resolve([]),
      ]);
      const byId = new Map<string, CatalogCard>();
      for (const match of italian) byId.set(match.id, { ...toCatalogCard(match, 'it', maps.it), nameEn });
      for (const match of english) {
        const existing = byId.get(match.id);
        const englishCard = { ...toCatalogCard(match, 'en', maps.en), nameIt };
        if (existing) {
          // Same card printed in both languages: offer the English copy as a second version.
          existing.imageUrl ??= englishCard.imageUrl;
          existing.thumbnailUrl ??= englishCard.thumbnailUrl;
          byId.set(`${match.id}${ENGLISH_SUFFIX}`, { ...englishCard, externalId: `${match.id}${ENGLISH_SUFFIX}` });
        } else byId.set(match.id, englishCard);
      }
      const printings = [...byId.values()]
        .sort((a, b) => (maps.order.get(b.setId ?? '') ?? -1) - (maps.order.get(a.setId ?? '') ?? -1));
      return printings.length ? printings : [card];
    });
  },
  async resolve(printing, signal) {
    const [italian, english] = await Promise.all([
      requestJson<CardDetail>(`/it/cards/${encodeURIComponent(pokemonCardId(printing.externalId))}`, signal).catch(() => null),
      requestJson<CardDetail>(`/en/cards/${encodeURIComponent(pokemonCardId(printing.externalId))}`, signal).catch(() => null),
    ]);
    const detail = (printing.language === 'en' ? english : italian) ?? italian ?? english;
    const typeLine = [detail?.category, detail?.stage ?? detail?.trainerType ?? detail?.energyType, detail?.types?.join('/')]
      .filter(Boolean)
      .join(' · ');
    return {
      ...printing,
      nameIt: italian?.name ?? printing.nameIt,
      nameEn: english?.name ?? printing.nameEn,
      // Set names in English, as for Magic and Yu-Gi-Oh!: they match CardTrader expansions.
      setName: english?.set?.name ?? detail?.set?.name ?? printing.setName,
      rarity: detail?.rarity ?? printing.rarity,
      colors: english?.types ?? printing.colors,
      typeLine: typeLine || printing.typeLine,
    };
  },
};
