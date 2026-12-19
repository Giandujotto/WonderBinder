import { cached, normalizeText, rankByName } from './cache';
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
};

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
async function searchByName(lang: Lang, name: string, signal?: AbortSignal, limit = 250) {
  const params = new URLSearchParams({ name, 'pagination:itemsPerPage': String(limit) });
  return (await requestJson<CardBrief[]>(`/${lang}/cards?${params.toString()}`, signal)) ?? [];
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

export const pokemonProvider: CardCatalogProvider = {
  game: 'pokemon',
  source: 'tcgdex',
  label: 'TCGdex',
  searchHint: 'Nome in italiano o inglese, es. Pikachu o Caos Gravitazionale',
  search(query, signal) {
    const trimmed = query.trim();
    return cached(`tcgdex:search:v2:${normalizeText(trimmed)}`, async () => {
      const [maps, italian, english] = await Promise.all([
        setMaps(signal),
        searchByName('it', trimmed, signal),
        searchByName('en', trimmed, signal),
      ]);
      // One result per distinct name: the user picks the exact printing in the next step.
      const byName = new Map<string, CatalogCard>();
      // Most Pokémon keep the same name in both languages, so a shared name is one result (Italian first).
      for (const card of italian) {
        const key = normalizeText(card.name);
        if (!byName.has(key) && card.image) byName.set(key, toCatalogCard(card, 'it', maps.it));
      }
      for (const card of english) {
        const key = normalizeText(card.name);
        const existing = byName.get(key);
        if (existing) existing.nameEn ??= card.name;
        else if (card.image) byName.set(key, toCatalogCard(card, 'en', maps.en));
      }
      return rankByName([...byName.values()], trimmed).slice(0, 20);
    });
  },
  getPrintings(card, signal) {
    // Italian and English printings together: some sets exist only in English on TCGdex.
    const nameIt = card.nameIt ?? (card.language === 'it' ? card.name : undefined);
    const nameEn = card.nameEn ?? (card.language === 'en' ? card.name : undefined);
    return cached(`tcgdex:prints:v3:${normalizeText(nameIt)}:${normalizeText(nameEn)}`, async () => {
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
      typeLine: typeLine || printing.typeLine,
    };
  },
};
